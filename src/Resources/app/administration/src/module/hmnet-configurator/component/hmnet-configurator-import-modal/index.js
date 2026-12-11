import template from './hmnet-configurator-import-modal.html.twig'
import { createFieldsCriteria } from '../../store/hmnet-configurator-product.store'

const { Component, Mixin } = Shopware
const { Criteria } = Shopware.Data

/**
 * "Positionen übernehmen": choose a product, select some or all of its configurator
 * positions and hand them to the parent, which appends copies to the current product.
 */
Component.register('hmnet-configurator-import-modal', {
	template,

	inject: ['repositoryFactory'],

	mixins: [Mixin.getByName('notification')],

	emits: ['import', 'modal-close'],

	props: {
		currentProductId: {
			type: String,
			required: false,
			default: null,
		},
	},

	data() {
		return {
			sourceProductId: null,
			sourceFields: [],
			selectedIds: [],
			isLoading: false,
		}
	},

	computed: {
		fieldRepository() {
			return this.repositoryFactory.create('hmnet_configurator_field')
		},

		productCriteria() {
			const criteria = new Criteria(1, 25)

			if (this.currentProductId) {
				criteria.addFilter(
					Criteria.not('AND', [Criteria.equals('id', this.currentProductId)])
				)
			}

			return criteria
		},

		columns() {
			return [
				{
					property: 'name',
					label: this.$tc('hmnet-configurator.table.columns.name'),
					primary: true,
				},
			]
		},

		hasSelection() {
			return this.selectedIds.length > 0
		},
	},

	methods: {
		async onProductChange(productId) {
			this.sourceProductId = productId
			this.sourceFields = []
			this.selectedIds = []

			if (!productId) {
				return
			}

			this.isLoading = true

			try {
				const result = await this.fieldRepository.search(
					createFieldsCriteria(productId),
					Shopware.Context.api
				)

				// Ignore late responses of a previously selected product
				if (this.sourceProductId === productId) {
					this.sourceFields = Array.from(result)
				}
			} catch (error) {
				console.error(error)
				this.createNotificationError({
					message: this.$tc('hmnet-configurator.notifications.loadError'),
				})
			} finally {
				this.isLoading = false
			}
		},

		onSelectionChange(selection) {
			this.selectedIds = Object.keys(selection ?? {})
		},

		onImport() {
			// Keep the order of the source product
			const selected = this.sourceFields.filter((field) =>
				this.selectedIds.includes(field.id)
			)

			if (!selected.length) {
				return
			}

			this.$emit('import', selected)
			this.$emit('modal-close')
		},
	},
})
