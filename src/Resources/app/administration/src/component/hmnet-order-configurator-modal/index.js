import template from './hmnet-order-configurator-modal.html.twig'
import './hmnet-order-configurator-modal.scss'
import patchProductLineItem from '../../util/patch-product-line-item'
import deleteOrderLineItems from '../../util/delete-order-line-items'

const { Component, Data, Mixin, Store, Utils } = Shopware

const NONE = '__none__'

/**
 * Choose the print options (configurator fields) of a product line item in the administration.
 *
 * The choice is passed like the storefront does it: as payload "hmnetProductConfigurator"
 * ({ fieldId: possibilityId }) on the product line item. The plugin's cart collector/processor
 * then add the option line items, setup/film costs and minimum quantities.
 *
 * mode "cart": admin order creation, the product is added to the cart again with the payload
 * mode "order": existing order, the payload is written to the product line item in the order
 *   version and its option/setup/film line items are deleted. The order recalculation (emitted by
 *   the grid after "saved") converts the order to a cart, where the processor rebuilds them.
 */
Component.register('hmnet-order-configurator-modal', {
	template,

	inject: ['repositoryFactory', 'cartStoreService'],

	mixins: [Mixin.getByName('notification')],

	emits: ['modal-close', 'saved'],

	props: {
		lineItem: {
			type: Object,
			required: true,
		},

		mode: {
			type: String,
			required: false,
			default: 'cart',
			validator: (value) => ['order', 'cart'].includes(value),
		},

		salesChannelId: {
			type: String,
			required: false,
			default: null,
		},

		versionContext: {
			type: Object,
			required: false,
			default: null,
		},
	},

	data() {
		return {
			isLoading: true,
			isSaving: false,
			fields: [],
			selection: {},
			initialSelection: {},
			showErrors: false,
		}
	},

	computed: {
		fieldRepository() {
			return this.repositoryFactory.create('hmnet_configurator_field')
		},

		lineItemRepository() {
			return this.repositoryFactory.create('order_line_item')
		},

		missingRequiredFieldIds() {
			return this.fields
				.filter((field) => field.isRequired && (!this.selection[field.id] || this.selection[field.id] === NONE))
				.map((field) => field.id)
		},

		productLabel() {
			return this.lineItem.label
		},
	},

	created() {
		this.loadFields()
	},

	methods: {
		async loadFields() {
			this.isLoading = true

			const criteria = new Data.Criteria(1, 100)
			criteria.addFilter(Data.Criteria.equals('productId', this.lineItem.referencedId))
			criteria.addAssociation('options.possibilities')
			criteria.addSorting(Data.Criteria.sort('position', 'ASC'))

			try {
				const result = await this.fieldRepository.search(criteria)
				this.fields = Array.from(result)
				this.initSelection()
			} catch {
				this.createNotificationError({
					message: this.$t('hmnet-configurator.orderCreate.loadError'),
				})
			} finally {
				this.isLoading = false
			}
		},

		/**
		 * Pre-fill from the current configuration: the option line items use the possibility id as
		 * id in the cart, order line items keep it as identifier
		 */
		initSelection() {
			const chosen = new Set(
				Array.from(this.lineItem.children || [])
					.filter((child) => child.type === 'hmnet-configurator')
					.flatMap((child) => [child.id, child.identifier])
			)

			const selection = {}
			this.fields.forEach((field) => {
				const possibility = this.possibilitiesOf(field).find((p) => chosen.has(p.id))
				selection[field.id] = possibility ? possibility.id : (field.isRequired ? null : NONE)
			})

			this.selection = selection
			this.initialSelection = { ...selection }
		},

		possibilitiesOf(field) {
			return this.sortByPosition(Array.from(field.options || []))
				.flatMap((option) => this.sortByPosition(Array.from(option.possibilities || [])))
		},

		fieldName(field) {
			return field.translated?.name || field.name
		},

		fieldOptions(field) {
			const entries = []

			if (!field.isRequired) {
				entries.push({ value: NONE, label: this.$t('hmnet-configurator.orderCreate.none') })
			}

			this.sortByPosition(Array.from(field.options || [])).forEach((option) => {
				const optionName = option.translated?.name || option.name || ''

				this.sortByPosition(Array.from(option.possibilities || [])).forEach((possibility) => {
					const possibilityName = possibility.translated?.name || possibility.name || ''

					entries.push({
						value: possibility.id,
						label: `${optionName} ${possibilityName}`.trim(),
					})
				})
			})

			return entries
		},

		sortByPosition(items) {
			return [...items].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
		},

		onSelect(fieldId, value) {
			this.selection = { ...this.selection, [fieldId]: value }
		},

		buildPayload() {
			const payload = {}

			Object.entries(this.selection).forEach(([fieldId, possibilityId]) => {
				if (possibilityId && possibilityId !== NONE) {
					payload[fieldId] = possibilityId
				}
			})

			return payload
		},

		isUnchanged() {
			return Object.keys(this.selection).every((key) => this.selection[key] === this.initialSelection[key])
		},

		async onSave() {
			if (this.missingRequiredFieldIds.length > 0) {
				this.showErrors = true

				return
			}

			if (this.isUnchanged()) {
				this.$emit('modal-close')

				return
			}

			if (this.mode === 'order') {
				await this.saveToOrder()

				return
			}

			const store = Store.get('swOrder')
			const contextToken = store.cart.token
			const oldId = this.lineItem.id

			this.isSaving = true

			try {
				// Add the product with the new configuration first, then remove the old line,
				// so the product doesn't get lost if adding fails.
				await this.addConfiguredProduct(contextToken)
				await store.removeLineItems({
					salesChannelId: this.salesChannelId,
					contextToken,
					lineItemKeys: [oldId],
				})

				this.$emit('modal-close')
			} catch (error) {
				this.createNotificationError({
					message: this.$t('hmnet-configurator.orderCreate.saveError'),
				})

				await store.getCart({ salesChannelId: this.salesChannelId, contextToken })
			} finally {
				this.isSaving = false
			}
		},

		/**
		 * The core cart service never sends a line item payload, so the request is sent here
		 */
		async addConfiguredProduct(contextToken) {
			const service = this.cartStoreService
			const configuration = this.buildPayload()
			const item = {
				id: Utils.createId(),
				referencedId: this.lineItem.referencedId,
				type: 'product',
				quantity: this.lineItem.quantity,
				stackable: true,
				removable: true,
				salesChannelId: this.salesChannelId,
			}

			if (Object.keys(configuration).length > 0) {
				item.payload = { hmnetProductConfigurator: configuration }
			}

			const response = await service.httpClient.post(
				`_proxy/store-api/${this.salesChannelId}/checkout/cart/line-item`,
				{ items: [item] },
				{ headers: { ...service.getBasicHeaders(), 'sw-context-token': contextToken } }
			)

			Store.get('swOrder').setCart(response.data)
		},

		/**
		 * Existing order: new configuration on the product line item, the old option/setup/film line
		 * items are deleted. Manual edits of the position are discarded (the configurator calculates
		 * it again).
		 */
		async saveToOrder() {
			const context = this.versionContext
			const toDelete = Array.from(this.lineItem.children || [])
				.filter((child) => ['hmnet-configurator', 'hmnet-configurator-setup-film'].includes(child.type))
				.map((child) => child.id)

			const payload = { ...(this.lineItem.payload || {}) }
			delete payload.hmnetManual
			delete payload.hmnetConfiguratorBasePrice
			payload.hmnetProductConfigurator = this.buildPayload()

			this.isSaving = true

			try {
				if (toDelete.length > 0) {
					await deleteOrderLineItems(this.lineItemRepository, toDelete, context)
				}

				await patchProductLineItem(this.lineItemRepository, this.lineItem, { payload }, context)
				this.lineItem.payload = payload

				this.$emit('saved')
				this.$emit('modal-close')
			} catch {
				this.createNotificationError({
					message: this.$t('hmnet-configurator.orderCreate.saveError'),
				})
			} finally {
				this.isSaving = false
			}
		},

		onCancel() {
			this.$emit('modal-close')
		},
	},
})
