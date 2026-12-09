import template from './sw-order-line-items-grid.html.twig'
import getConfiguratorDisplayPrice from '../../util/configurator-display-price'

const { Component, Data } = Shopware

/**
 * Order detail:
 * - Configured products show the product price only. The options and setup/film costs are listed
 *   with their own prices in the nested line items modal.
 * - "Druckoptionen wählen" chooses the print options of a product with configurator fields, also
 *   for products added to the order in the administration.
 * - "Positionen bearbeiten" (edit mode) opens the position editor: product price, label and
 *   price of options and setup/film costs, deleting/adding rows.
 */
Component.override('sw-order-line-items-grid', {
	template,

	data() {
		return {
			hmnetEditorItem: null,
			hmnetConfiguratorItem: null,
			hmnetConfigurableProductIds: {},
		}
	},

	computed: {
		hmnetConfiguratorFieldRepository() {
			return this.repositoryFactory.create('hmnet_configurator_field')
		},
	},

	watch: {
		'order.lineItems': {
			immediate: true,
			handler(lineItems) {
				this.hmnetLoadConfigurableProducts(Array.from(lineItems || []))
			},
		},
	},

	methods: {
		/**
		 * Remembers which products of the order have configurator fields (one request per new product)
		 */
		async hmnetLoadConfigurableProducts(lineItems) {
			const productIds = lineItems
				.filter((item) => item?.type === 'product' && !item.parentId && (item.productId || item.referencedId))
				.map((item) => item.productId || item.referencedId)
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
			const productId = item?.productId || item?.referencedId

			return item?.type === 'product' && this.hmnetConfigurableProductIds[productId] === true
		},

		hmnetOpenConfigurator(item) {
			this.hmnetConfiguratorItem = item
		},

		hmnetCloseConfigurator() {
			this.hmnetConfiguratorItem = null
		},

		hmnetDisplayValue(item, field) {
			const displayPrice = getConfiguratorDisplayPrice(item)

			return displayPrice ? displayPrice[field] : item[field]
		},

		hmnetHasConfiguratorChildren(item) {
			return item?.type === 'product' && Array.from(item.children || []).some((child) =>
				['hmnet-configurator', 'hmnet-configurator-setup-film'].includes(child.type)
			)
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

		/**
		 * The changes are saved in the order version: recalculate and reload like the core does
		 * after adding a line item
		 */
		hmnetOnOrderChanged() {
			this.$emit('item-edit')
		},
	},
})
