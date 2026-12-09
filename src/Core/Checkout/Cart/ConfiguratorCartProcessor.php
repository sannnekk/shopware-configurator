<?php

namespace HMnet\Configurator\Core\Checkout\Cart;

use Shopware\Core\Checkout\Cart\Cart;
use Shopware\Core\Checkout\Cart\CartBehavior;
use Shopware\Core\Checkout\Cart\CartProcessorInterface;
use Shopware\Core\Checkout\Cart\LineItem\CartDataCollection;
use Shopware\Core\Checkout\Cart\LineItem\LineItem;
use Shopware\Core\Framework\DataAbstractionLayer\EntityCollection;
use Shopware\Core\System\SalesChannel\SalesChannelContext;
use HMnet\Configurator\Core\Content\Configurator\ConfiguratorFieldEntity;
use HMnet\Configurator\Service\ConfiguratorLineItemHandler;
use HMnet\Configurator\Service\ConfiguratorPriceService;
use HMnet\Configurator\Service\SetupFilmLineItemHandler;
use HMnet\Configurator\Utils\FieldUtils;
use HMnet\Configurator\Utils\PriceUtils;
use Psr\Log\LoggerInterface;
use Shopware\Core\Checkout\Cart\Price\Struct\CalculatedPrice;
use Shopware\Core\Checkout\Cart\Price\Struct\CartPrice;
use Shopware\Core\Checkout\Cart\Tax\Struct\CalculatedTaxCollection;
use Shopware\Core\Checkout\Cart\Tax\Struct\TaxRuleCollection;
use Shopware\Core\Checkout\Cart\Tax\TaxCalculator;

class ConfiguratorCartProcessor implements CartProcessorInterface
{
	/**
	 * Product line item edited manually in the administration: its children are not rebuilt,
	 * repriced from the configurator or forced to the product quantity anymore.
	 */
	public const PAYLOAD_MANUAL = 'hmnetManual';

	/**
	 * Child line item: manual unit price (setup/film: the one-off amount)
	 */
	public const PAYLOAD_MANUAL_UNIT_PRICE = 'hmnetManualUnitPrice';

	// Child quantities always follow the product quantity: Shopware requires the quantity of a child
	// to be a multiple of its parent's (LineItem::validateChildQuantity) when an order is recalculated.

	private ConfiguratorLineItemHandler $configuratorFactory;

	private SetupFilmLineItemHandler $setupFilmFactory;

	private LoggerInterface $logger;

	private TaxCalculator $taxCalculator;

	private ConfiguratorPriceService $priceService;

	public function __construct(
		ConfiguratorLineItemHandler $configuratorFactory,
		SetupFilmLineItemHandler $setupFilmFactory,
		LoggerInterface $logger,
		TaxCalculator $taxCalculator,
		ConfiguratorPriceService $priceService
	) {
		$this->configuratorFactory = $configuratorFactory;
		$this->setupFilmFactory = $setupFilmFactory;
		$this->logger = $logger;
		$this->taxCalculator = $taxCalculator;
		$this->priceService = $priceService;
	}

	public function process(
		CartDataCollection $data,
		Cart $original,
		Cart $toCalculate,
		SalesChannelContext $context,
		CartBehavior $behavior
	): void {
		$this->enforceMinimumQuantities($data, $toCalculate, $context);
		$this->addChildrenToCart($data, $toCalculate, $context);
		$this->adjustChildQuantities($toCalculate);
		$this->adjustChildPrices($toCalculate, $context);
		$this->addSetupAndFilmPrices($toCalculate, $context);
	}

	public static function isManual(LineItem $lineItem): bool
	{
		return $lineItem->getPayloadValue(self::PAYLOAD_MANUAL) === true;
	}

	/**
	 * Enforce minimum quantities based on selected options' price tiers
	 */
	private function enforceMinimumQuantities(CartDataCollection $data, Cart $toCalculate, SalesChannelContext $context): void
	{
		foreach ($toCalculate->getLineItems()->filterType(LineItem::PRODUCT_LINE_ITEM_TYPE) as $lineItem) {
			$lineItemData = $data->get($lineItem->getId());

			if (!$lineItemData || self::isManual($lineItem)) {
				continue;
			}

			[$payload, $fieldEntities] = $lineItemData;

			if (!$fieldEntities || !($fieldEntities instanceof EntityCollection) || $fieldEntities->count() === 0) {
				continue;
			}

			$currentQuantity = $lineItem->getQuantity();
			$minQuantityResult = $this->priceService->determineMinimumQuantity(
				$fieldEntities->getElements(),
				$payload,
				$currentQuantity
			);

			if ($minQuantityResult['adjusted'] && $minQuantityResult['effectiveQuantity'] > $currentQuantity) {
				$lineItem->setQuantity($minQuantityResult['effectiveQuantity']);

				// Store hint in payload for potential display
				if ($minQuantityResult['hint']) {
					$lineItem->setPayloadValue('hmnetMinimumQuantityHint', $minQuantityResult['hint']);
				}
			}
		}
	}

	/**
	 * Add all the chosen options as child line items
	 */
	private function addChildrenToCart(CartDataCollection $data, Cart $toCalculate, SalesChannelContext $context): void
	{
		foreach ($toCalculate->getLineItems()->filterType(LineItem::PRODUCT_LINE_ITEM_TYPE) as $lineItem) {
			$lineItemData = $data->get($lineItem->getId());

			if (!$lineItemData) {
				continue;
			}

			[$payload, $fieldEntities] = $lineItemData;

			if (!$fieldEntities) {
				continue;
			}

			$children = $this->generateChildrenFromFields(
				$fieldEntities,
				$payload,
				$lineItem->getQuantity(),
				$context
			);

			foreach ($children as $child) {
				$lineItem->addChild($child);
			}

			$data->remove($lineItem->getId());
		}
	}

	/**
	 * Ensure that child line items have the same quantity as their parent
	 */
	private function adjustChildQuantities(Cart $toCalculate): void
	{
		foreach ($toCalculate->getLineItems()->filterFlatByType(LineItem::PRODUCT_LINE_ITEM_TYPE) as $lineItem) {
			if ($lineItem->hasChildren()) {
				$quantity = $lineItem->getQuantity();

				foreach ($lineItem->getChildren()->filterType(ConfiguratorLineItemHandler::TYPE) as $child) {
					$child->setQuantity($quantity);
				}
			}
		}
	}

	/**
	 * Adjust prices of child line items based on chosen possibilities
	 */
	private function adjustChildPrices(Cart $toCalculate, SalesChannelContext $context): void
	{
		foreach ($toCalculate->getLineItems()->filterFlatByType(LineItem::PRODUCT_LINE_ITEM_TYPE) as $lineItem) {
			if (!$lineItem->hasChildren()) {
				continue;
			}

			$parentPrice = $lineItem->getPrice();

			if ($parentPrice === null) {
				continue;
			}

			$children = $lineItem->getChildren()->filterFlatByType(ConfiguratorLineItemHandler::TYPE);

			if ($children === []) {
				continue;
			}

			$lineItem->setPayloadValue('hmnetConfiguratorBasePrice', [
				'unit' => $parentPrice->getUnitPrice(),
				'total' => $parentPrice->getTotalPrice()
			]);

			$childTotalPrice = 0.0;
			$childTaxes = new CalculatedTaxCollection([]);

			foreach ($children as $child) {
				$childPrice = $this->buildChildPrice($child, $parentPrice->getTaxRules(), $context);
				$child->setPrice($childPrice);

				$childTotalPrice += $childPrice->getTotalPrice();
				PriceUtils::mergeTaxes($childTaxes, $childPrice->getCalculatedTaxes());
			}

			if ($childTotalPrice <= 0.0) {
				continue;
			}

			$quantity = max(1, $lineItem->getQuantity());
			$additionalUnitPrice = $childTotalPrice / $quantity;

			$parentTaxes = PriceUtils::cloneTaxes($parentPrice->getCalculatedTaxes());
			PriceUtils::mergeTaxes($parentTaxes, $childTaxes);

			// Include configurator child surcharges directly in the parent product price as cart totals only consider top-level items.
			$parentPrice->overwrite(
				$parentPrice->getUnitPrice() + $additionalUnitPrice,
				$parentPrice->getTotalPrice() + $childTotalPrice,
				$parentTaxes
			);
		}
	}

	/**
	 * Add setup and film prices
	 */
	private function addSetupAndFilmPrices(Cart $toCalculate, SalesChannelContext $context): void
	{
		foreach ($toCalculate->getLineItems()->filterType(LineItem::PRODUCT_LINE_ITEM_TYPE) as $lineItem) {
			if (self::isManual($lineItem)) {
				$this->addManualSetupAndFilmPrices($lineItem, $context);

				continue;
			}

			$configuratorChildren = $lineItem->getChildren()->filterFlatByType(ConfiguratorLineItemHandler::TYPE);
			$taxRules = $lineItem->getPrice()->getTaxRules();
			$productId = $lineItem->getReferencedId();
			$productQuantity = $lineItem->getQuantity();

			if (count($configuratorChildren) === 0) {
				continue;
			}

			// Setup/film children are rebuilt on every calculation. Drop the ones from the previous
			// calculation first: LineItemCollection::add() merges items with an existing id by summing
			// their quantities, which inflated the quantity on each recalculation and broke the
			// cart hash check on order submit (CHECKOUT__CART_HASH_MISMATCH).
			foreach ($lineItem->getChildren()->filterType(SetupFilmLineItemHandler::TYPE) as $staleChild) {
				$lineItem->getChildren()->remove($staleChild->getId());
			}

			[$lineItemsWithSetupPrice, $lineItemsWithFilmPrice] = FieldUtils::getSetupAndFilmLineItems($configuratorChildren);

			$setupPriceLineItem = $this->setupFilmFactory->create([
				'productId' => $productId,
				'taxRules' => $taxRules,
				'type' => 'setup',
				'lineItems' => $lineItemsWithSetupPrice
			], $context);
			$setupPriceLineItem->setQuantity($productQuantity);

			$filmPriceLineItem = $this->setupFilmFactory->create([
				'productId' => $productId,
				'taxRules' => $taxRules,
				'type' => 'film',
				'lineItems' => $lineItemsWithFilmPrice
			], $context);
			$filmPriceLineItem->setQuantity($productQuantity);

			// attach setup/film line items as children when they contain positions
			$additionalTotal = 0.0;
			$additionalTaxes = new CalculatedTaxCollection([]);

			if ($setupPriceLineItem && $setupPriceLineItem->getPrice()) {
				$lineItem->addChild($setupPriceLineItem);
				$additionalTotal += $setupPriceLineItem->getPrice()->getTotalPrice();
				PriceUtils::mergeTaxes($additionalTaxes, $setupPriceLineItem->getPrice()->getCalculatedTaxes());
			}

			if ($filmPriceLineItem && $filmPriceLineItem->getPrice()) {
				$lineItem->addChild($filmPriceLineItem);
				$additionalTotal += $filmPriceLineItem->getPrice()->getTotalPrice();
				PriceUtils::mergeTaxes($additionalTaxes, $filmPriceLineItem->getPrice()->getCalculatedTaxes());
			}

			if ($additionalTotal <= 0.0) {
				continue;
			}

			$quantity = max(1, $lineItem->getQuantity());
			$additionalUnitPrice = $additionalTotal / $quantity;

			$parentPrice = $lineItem->getPrice();
			if ($parentPrice === null) {
				continue;
			}

			$parentTaxes = PriceUtils::cloneTaxes($parentPrice->getCalculatedTaxes());
			PriceUtils::mergeTaxes($parentTaxes, $additionalTaxes);

			$parentPrice->overwrite(
				$parentPrice->getUnitPrice() + $additionalUnitPrice,
				$parentPrice->getTotalPrice() + $additionalTotal,
				$parentTaxes
			);
		}
	}

	/**
	 * Manually edited products: the setup/film line items are kept as they are (deleted ones stay
	 * deleted), only their (manual) amounts are recalculated and added to the product price.
	 */
	private function addManualSetupAndFilmPrices(LineItem $lineItem, SalesChannelContext $context): void
	{
		$parentPrice = $lineItem->getPrice();

		if ($parentPrice === null) {
			return;
		}

		// Without options adjustChildPrices() did not store the base price for the display
		if ($lineItem->getChildren()->filterFlatByType(ConfiguratorLineItemHandler::TYPE) === []) {
			$lineItem->setPayloadValue('hmnetConfiguratorBasePrice', [
				'unit' => $parentPrice->getUnitPrice(),
				'total' => $parentPrice->getTotalPrice()
			]);
		}

		$taxRules = $parentPrice->getTaxRules();
		$additionalTotal = 0.0;
		$additionalTaxes = new CalculatedTaxCollection([]);

		foreach ($lineItem->getChildren()->filterType(SetupFilmLineItemHandler::TYPE) as $child) {
			$manualPrice = $child->getPayload()[self::PAYLOAD_MANUAL_UNIT_PRICE] ?? null;
			$amount = is_numeric($manualPrice)
				? (float) $manualPrice
				: ($child->getPrice()?->getTotalPrice() ?? 0.0);
			$amount = (float) max(0.0, $amount);

			// One-off amount, like SetupFilmLineItemHandler::create()
			$child->setPrice(new CalculatedPrice(
				$amount,
				$amount,
				$this->calculateTaxes($amount, $taxRules, $context),
				$taxRules,
				1
			));
			$child->setQuantity($lineItem->getQuantity());

			$additionalTotal += $amount;
			PriceUtils::mergeTaxes($additionalTaxes, $child->getPrice()->getCalculatedTaxes());
		}

		if ($additionalTotal <= 0.0) {
			return;
		}

		$quantity = max(1, $lineItem->getQuantity());
		$parentTaxes = PriceUtils::cloneTaxes($parentPrice->getCalculatedTaxes());
		PriceUtils::mergeTaxes($parentTaxes, $additionalTaxes);

		$parentPrice->overwrite(
			$parentPrice->getUnitPrice() + $additionalTotal / $quantity,
			$parentPrice->getTotalPrice() + $additionalTotal,
			$parentTaxes
		);
	}

	/**
	 * Build calculated price for a child line item
	 */
	private function buildChildPrice(LineItem $child, TaxRuleCollection $taxRules, SalesChannelContext $context): CalculatedPrice
	{
		$quantity = max(1, $child->getQuantity());
		$payload = $child->getPayload();
		$manualUnitPrice = $payload[self::PAYLOAD_MANUAL_UNIT_PRICE] ?? null;

		if (is_numeric($manualUnitPrice)) {
			// Price set manually in the administration
			$unitPrice = (float) $manualUnitPrice;
		} else {
			$priceTiers = $payload['priceTiers'] ?? [];
			$multiplicator = (float) ($payload['multiplicator'] ?? 1.0);

			$unitPrice = FieldUtils::getPriceFromTiers($priceTiers, $quantity) * $multiplicator;
		}

		$unitPrice = (float) max(0.0, $unitPrice);
		$totalPrice = $unitPrice * $quantity;

		$taxes = $this->calculateTaxes($totalPrice, $taxRules, $context);

		return new CalculatedPrice(
			$unitPrice,
			$totalPrice,
			$taxes,
			$taxRules,
			$quantity
		);
	}

	/**
	 * Generates taxes for a given amount based on tax rules
	 */
	private function calculateTaxes(float $amount, TaxRuleCollection $taxRules, SalesChannelContext $context): CalculatedTaxCollection
	{
		if ($amount <= 0.0 || \count($taxRules) === 0) {
			return new CalculatedTaxCollection([]);
		}

		$taxState = $context->getTaxState();

		if ($taxState === CartPrice::TAX_STATE_FREE) {
			return new CalculatedTaxCollection([]);
		}

		if ($taxState === CartPrice::TAX_STATE_NET) {
			return $this->taxCalculator->calculateNetTaxes($amount, $taxRules);
		}

		return $this->taxCalculator->calculateGrossTaxes($amount, $taxRules);
	}

	/**
	 * Generates child line items from field entities and payload
	 * 
	 * @param EntityCollection<ConfiguratorFieldEntity> $fields
	 * @param array<string, string> $payload `fieldId => $chosenPossibilityId`
	 * @param int $quantity
	 * @param SalesChannelContext $context
	 * @return array<\Shopware\Core\Checkout\Cart\LineItem\LineItem>
	 */
	private function generateChildrenFromFields(EntityCollection $fieldEntities, array $payload, int $quantity, SalesChannelContext $context): array
	{
		$children = [];

		foreach ($fieldEntities as $field) {
			$chosenPossibilityId = $payload[$field->id] ?? null;

			$child = $this->configuratorFactory->create([
				'type' => ConfiguratorLineItemHandler::TYPE,
				'referencedId' => $field->id,
				'quantity' => $quantity,
				'possibilityId' => $chosenPossibilityId,
				'fieldEntity' => $field
			], $context);

			$children[] = $child;
		}

		return $children;
	}
}
