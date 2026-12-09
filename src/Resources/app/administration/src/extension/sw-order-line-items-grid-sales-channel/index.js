import template from './sw-order-line-items-grid-sales-channel.html.twig'
import getConfiguratorDisplayPrice from '../../util/configurator-display-price'

const { Component, Data } = Shopware

/**
 * Order creation in the administration:
 * - "Druckoptionen wählen" lets the user choose the print options of a configurable product. They are
 *   sent as line item payload, the cart logic of the plugin does the rest (like in the storefront).
 * - Configured products look like in the order detail: list button in front of the name opening the
 *   nested line items modal (options with prices), the product row shows the product price only.
 * - "Positionen bearbeiten" opens the position editor (manual prices/labels, delete/add rows).
 */
Component.override('sw-order-line-items-grid-sales-channel', {
	template,

	inject: ['repositoryFactory'],

	data() {
		return {
			hmnetConfigurableProductIds: {},
			hmnetConfiguratorItem: null,
			hmnetNestedLineItem: null,
			hmnetEditorItem: null,
		}
	},

	computed: {
		hmnetConfiguratorFieldRepository() {
			return this.repositoryFactory.create('hmnet_configurator_field')
		},

		/**
		 * The nested line items modal reads the currency from the order
		 */
		hmnetModalOrder() {
			return { currency: this.currency }
		},
	},

	watch: {
		'cart.lineItems': {
			immediate: true,
			handler(lineItems) {
				this.hmnetLoadConfigurableProducts(lineItems || [])
			},
		},
	},

	methods: {
		/**
		 * Remembers which products in the cart have configurator fields (one request per new product)
		 */
		async hmnetLoadConfigurableProducts(lineItems) {
			const productIds = lineItems
				.filter((item) => item.type === 'product' && item.referencedId)
				.map((item) => item.referencedId)
				.filter((id) => !(id in this.hmnetConfigurableProductIds))

			if (productIds.length === 0) {
				return
			}

			const criteria = new Data.Criteria(1, 500)
			criteria.addFilter(Data.Criteria.equalsAny('productId', [...new Set(productIds)]))

			try {
				const result = await this.hmnetConfiguratorFieldRepository.search(criteria)
				const configurable = new Set(result.map((field) => field.productId))
				const state = { ...this.hmnetConfigurableProductIds }

				productIds.forEach((id) => {
					state[id] = configurable.has(id)
				})

				this.hmnetConfigurableProductIds = state
			} catch {
				// No configurator action then, the core grid keeps working
			}
		},

		hmnetIsConfigurable(item) {
			return item?.type === 'product' && this.hmnetConfigurableProductIds[item.referencedId] === true
		},

		hmnetHasConfiguratorChildren(item) {
			return Array.from(item?.children || []).some((child) =>
				['hmnet-configurator', 'hmnet-configurator-setup-film'].includes(child.type)
			)
		},

		/**
		 * Cart line items keep their prices in "price", order line items (used by the nested line
		 * items modal and the display price util) have unitPrice/totalPrice/nestingLevel.
		 */
		hmnetToOrderLineItem(item, nestingLevel = 1) {
			const price = item.price || {}

			return {
				id: item.id,
				label: item.label,
				type: item.type,
				quantity: item.quantity,
				payload: item.payload || {},
				unitPrice: price.unitPrice ?? 0,
				totalPrice: price.totalPrice ?? 0,
				price: { ...price, taxRules: price.taxRules || [] },
				nestingLevel,
				children: Array.from(item.children || []).map((child) =>
					this.hmnetToOrderLineItem(child, nestingLevel + 1)
				),
			}
		},

		/**
		 * Product price without the folded-in option/setup costs (same as in the order detail)
		 */
		hmnetDisplayPrice(item, field) {
			if (item?.type === 'product' && this.hmnetHasConfiguratorChildren(item)) {
				const displayPrice = getConfiguratorDisplayPrice(this.hmnetToOrderLineItem(item))

				if (displayPrice) {
					return displayPrice[field]
				}
			}

			return item?.price?.[field]
		},

		hmnetOpenNestedLineItems(item) {
			this.hmnetNestedLineItem = this.hmnetToOrderLineItem(item)
		},

		hmnetCloseNestedLineItems() {
			this.hmnetNestedLineItem = null
		},

		hmnetOpenConfigurator(item) {
			this.hmnetConfiguratorItem = item
		},

		hmnetCloseConfigurator() {
			this.hmnetConfiguratorItem = null
		},

		hmnetIsManual(item) {
			return item?.payload?.hmnetManual === true
		},

		hmnetOpenPositionEditor(item) {
			this.hmnetEditorItem = item
		},

		hmnetClosePositionEditor() {
			this.hmnetEditorItem = null
		},
	},
})
