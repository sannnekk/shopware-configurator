<?php

declare(strict_types=1);

namespace HMnet\Configurator\Controller\Admin;

use HMnet\Configurator\Service\ConfiguratorLineItemHandler;
use Shopware\Core\Checkout\Cart\LineItem\LineItem;
use Shopware\Core\Checkout\Cart\Price\Struct\QuantityPriceDefinition;
use Shopware\Core\Checkout\Cart\Tax\Struct\TaxRuleCollection;
use Shopware\Core\Checkout\CheckoutPermissions;
use Shopware\Core\Content\Product\Cart\ProductCartProcessor;
use Shopware\Core\Framework\Struct\ArrayEntity;
use Shopware\Core\Checkout\Cart\SalesChannel\CartService;
use Shopware\Core\Framework\Context;
use Shopware\Core\Framework\Uuid\Uuid;
use Shopware\Core\PlatformRequest;
use Shopware\Core\System\SalesChannel\Context\SalesChannelContextServiceInterface;
use Shopware\Core\System\SalesChannel\Context\SalesChannelContextServiceParameters;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Order creation in the administration: applies the manual changes of a configured product
 * (positions editor) to the cart. The Store API cannot change child line items.
 *
 * The request contains the changes as computed by the administration (the same ones are written
 * to order line items when editing an existing order):
 * - basePrice: product unit price (without options), set like the admin price overwrite of the core
 *   (price definition + "customPrice" extension), so promotions use it as well
 * - resetPrice: true removes such a price, the product price is calculated from the product again
 * - payload: payload values of the product line item (null removes a value)
 * - children: [{id, label?, payload?, remove?}] changes of existing child line items
 * - added: [{id, label, payload}] new option line items (quantity = product quantity)
 */
#[Route(defaults: ['_routeScope' => ['api']])]
class OrderCartEditController
{
	public function __construct(
		private readonly CartService $cartService,
		private readonly SalesChannelContextServiceInterface $contextService
	) {}

	#[Route(
		path: '/api/_action/hmnet-configurator/cart/line-item/{lineItemId}',
		name: 'api.action.hmnet-configurator.cart.line-item.edit',
		methods: ['POST'],
		defaults: ['_acl' => ['order.creator']]
	)]
	public function edit(string $lineItemId, Request $request, Context $context): Response
	{
		$salesChannelId = (string) $request->request->get('salesChannelId', '');
		$contextToken = (string) $request->request->get('contextToken', '');

		if (!Uuid::isValid($salesChannelId) || $contextToken === '') {
			return new JsonResponse(['errors' => [['detail' => 'salesChannelId and contextToken are required']]], Response::HTTP_BAD_REQUEST);
		}

		$salesChannelContext = $this->contextService->get(new SalesChannelContextServiceParameters(
			$salesChannelId,
			$contextToken,
			$request->headers->get(PlatformRequest::HEADER_LANGUAGE_ID),
			null,
			null,
			$context
		));

		$cart = $this->cartService->getCart($contextToken, $salesChannelContext, false);
		$lineItem = $cart->getLineItems()->get($lineItemId);

		if ($lineItem === null || $lineItem->getType() !== LineItem::PRODUCT_LINE_ITEM_TYPE) {
			return new JsonResponse(['errors' => [['detail' => 'Line item not found']]], Response::HTTP_NOT_FOUND);
		}

		$basePrice = $request->request->get('basePrice');

		if (is_numeric($basePrice)) {
			if (!$salesChannelContext->hasPermission(CheckoutPermissions::ALLOW_PRODUCT_PRICE_OVERWRITES)) {
				return new JsonResponse(['errors' => [['detail' => 'Price overwrites are not allowed in this context']]], Response::HTTP_FORBIDDEN);
			}

			$definition = $lineItem->getPriceDefinition();
			$taxRules = $definition instanceof QuantityPriceDefinition
				? $definition->getTaxRules()
				: ($lineItem->getPrice()?->getTaxRules() ?? new TaxRuleCollection());

			$lineItem->setPriceDefinition(new QuantityPriceDefinition(max(0.0, (float) $basePrice), $taxRules, $lineItem->getQuantity()));
			$lineItem->addExtension(ProductCartProcessor::CUSTOM_PRICE, new ArrayEntity());
		} elseif ($request->request->getBoolean('resetPrice')) {
			$lineItem->removeExtension(ProductCartProcessor::CUSTOM_PRICE);
			// Makes the product cart collector load the product (and its price) again
			$lineItem->markModified();
		}

		$this->applyPayload($lineItem, $request->request->all('payload'));

		foreach ($request->request->all('children') as $change) {
			$child = $lineItem->getChildren()->get((string) ($change['id'] ?? ''));

			if ($child === null) {
				continue;
			}

			if (!empty($change['remove'])) {
				$lineItem->getChildren()->remove($child->getId());

				continue;
			}

			$this->applyChange($child, $change);
		}

		foreach ($request->request->all('added') as $added) {
			$id = (string) ($added['id'] ?? '');

			if (!Uuid::isValid($id) || $lineItem->getChildren()->has($id)) {
				continue;
			}

			// Child quantities always follow the product quantity (see ConfiguratorCartProcessor)
			$child = new LineItem($id, ConfiguratorLineItemHandler::TYPE, null, $lineItem->getQuantity());
			$child->setStackable(true);
			$child->setRemovable(false);
			$this->applyChange($child, $added);

			$lineItem->addChild($child);
		}

		$cart->markModified();
		$this->cartService->recalculate($cart, $salesChannelContext);

		return new JsonResponse(['success' => true]);
	}

	/**
	 * @param array<string, mixed> $change
	 */
	private function applyChange(LineItem $lineItem, array $change): void
	{
		if (isset($change['label']) && \is_string($change['label'])) {
			$lineItem->setLabel($change['label']);
		}

		if (isset($change['payload']) && \is_array($change['payload'])) {
			$this->applyPayload($lineItem, $change['payload']);
		}
	}

	/**
	 * @param array<string, mixed> $payload
	 */
	private function applyPayload(LineItem $lineItem, array $payload): void
	{
		foreach ($payload as $key => $value) {
			if ($value === null) {
				if ($lineItem->hasPayloadValue((string) $key)) {
					$lineItem->removePayloadValue((string) $key);
				}
			} else {
				$lineItem->setPayloadValue((string) $key, $value);
			}
		}
	}
}
