import template from './hmnet-configurator-position-editor-modal.html.twig'
import './hmnet-configurator-position-editor-modal.scss'
import getConfiguratorDisplayPrice from '../../util/configurator-display-price'
import patchProductLineItem from '../../util/patch-product-line-item'
import deleteOrderLineItems from '../../util/delete-order-line-items'

const { Component, Mixin, Store, Utils } = Shopware

const OPTION_TYPE = 'hmnet-configurator'
const SETUP_FILM_TYPE = 'hmnet-configurator-setup-film'

// Payload keys, see ConfiguratorCartProcessor
const MANUAL = 'hmnetManual'
const MANUAL_UNIT_PRICE = 'hmnetManualUnitPrice'
const FREE_ROW = 'hmnetFreeRow'
const ORIGINAL_LABEL = 'hmnetOriginalLabel'
const ORIGINAL_POSITIONS = 'hmnetOriginalPositions'

const LABEL_PARTS = ['fieldName', 'optionName', 'possibilityName', 'costType']

/**
 * Manual editing of a configured product: product price, label and price of the options and
 * setup/film costs, deleting rows and adding further costs.
 *
 * The product price is set like the core's price overwrite (price definition), so promotions use it.
 * The product line item gets the payload flag "hmnetManual": the configurator cart processor
 * then keeps its children as they are instead of rebuilding them (deleted rows stay deleted).
 * Option quantities always follow the product quantity (Shopware requires child quantities to be
 * a multiple of the parent's), setup/film costs are one-off amounts.
 *
 * mode "order": existing order, written to the order version, then recalculated by the grid
 * mode "cart": admin order creation, applied to the cart by the plugin's admin API endpoint
 */
Component.register('hmnet-configurator-position-editor-modal', {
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
			required: true,
			validator: (value) => ['order', 'cart'].includes(value),
		},

		currencyIsoCode: {
			type: String,
			required: true,
		},

		versionContext: {
			type: Object,
			required: false,
			default: null,
		},

		salesChannelId: {
			type: String,
			required: false,
			default: null,
		},
	},

	data() {
		return {
			isSaving: false,
			showResetConfirm: false,
			basePrice: 0,
			initialBasePrice: 0,
			rows: [],
		}
	},

	computed: {
		lineItemRepository() {
			return this.repositoryFactory.create('order_line_item')
		},

		currencyFilter() {
			return Shopware.Filter.getByName('currency')
		},

		quantity() {
			return Math.max(1, this.lineItem.quantity || 1)
		},

		isManual() {
			return this.lineItem.payload?.[MANUAL] === true
		},

		visibleRows() {
			return this.rows.filter((row) => !row.deleted)
		},

		total() {
			return this.visibleRows.reduce((sum, row) => sum + this.rowTotal(row), this.basePrice * this.quantity)
		},

		hasChanges() {
			return this.basePrice !== this.initialBasePrice
				|| this.rows.some((row) => row.isNew || row.deleted || this.labelChanged(row) || this.priceChanged(row))
		},

		hasInvalidRows() {
			return this.visibleRows.some((row) => !String(row.label || '').trim())
		},
	},

	created() {
		this.initRows()
	},

	methods: {
		initRows() {
			// The price definition holds the product price without options (see ProductCartProcessor)
			const definitionPrice = this.lineItem.priceDefinition?.price
			const displayPrice = getConfiguratorDisplayPrice(this.toOrderShape(this.lineItem))

			this.basePrice = this.round(typeof definitionPrice === 'number'
				? definitionPrice
				: (displayPrice?.unitPrice ?? this.price(this.lineItem).unitPrice))
			this.initialBasePrice = this.basePrice

			this.rows = this.children(this.lineItem)
				.filter((child) => [OPTION_TYPE, SETUP_FILM_TYPE].includes(child.type))
				.map((child) => {
					const isOneOff = child.type === SETUP_FILM_TYPE
					const price = isOneOff ? this.price(child).totalPrice : this.price(child).unitPrice
					const label = child.label || ''

					return {
						id: child.id,
						type: child.type,
						isOneOff,
						isFree: child.payload?.[FREE_ROW] === true,
						label,
						initialLabel: label,
						price: this.round(price),
						initialPrice: this.round(price),
						isNew: false,
						deleted: false,
					}
				})
		},

		children(item) {
			return Array.from(item.children || [])
		},

		/**
		 * Cart line items keep their prices in "price", order line items have unitPrice/totalPrice
		 */
		price(item) {
			if (this.mode === 'cart') {
				return { unitPrice: item.price?.unitPrice ?? 0, totalPrice: item.price?.totalPrice ?? 0 }
			}

			return { unitPrice: item.unitPrice ?? 0, totalPrice: item.totalPrice ?? 0 }
		},

		toOrderShape(item) {
			return {
				type: item.type,
				quantity: item.quantity,
				payload: item.payload || {},
				...this.price(item),
				children: this.children(item).map((child) => ({
					type: child.type,
					payload: child.payload || {},
					...this.price(child),
				})),
			}
		},

		round(value) {
			return Math.round((Number(value) || 0) * 10000) / 10000
		},

		rowQuantity(row) {
			return row.isOneOff ? 1 : this.quantity
		},

		rowTotal(row) {
			return (Number(row.price) || 0) * this.rowQuantity(row)
		},

		labelChanged(row) {
			return row.label !== row.initialLabel
		},

		priceChanged(row) {
			return row.price !== row.initialPrice
		},

		rowTypeLabel(row) {
			if (row.isOneOff) {
				return this.$t('hmnet-configurator.positionEditor.typeOneOff')
			}

			return row.isFree
				? this.$t('hmnet-configurator.positionEditor.typeFree')
				: this.$t('hmnet-configurator.positionEditor.typeOption')
		},

		formatPrice(value) {
			return this.currencyFilter(value, this.currencyIsoCode)
		},

		onBasePriceChange(value) {
			this.basePrice = this.round(value)
		},

		onRowPriceChange(row, value) {
			row.price = this.round(value)
		},

		onDeleteRow(row) {
			if (row.isNew) {
				this.rows = this.rows.filter((item) => item !== row)

				return
			}

			row.deleted = true
		},

		onRestoreRow(row) {
			row.deleted = false
		},

		onAddRow() {
			this.rows.push({
				id: Utils.createId(),
				type: OPTION_TYPE,
				isOneOff: false,
				isFree: true,
				label: '',
				initialLabel: '',
				price: 0,
				initialPrice: 0,
				isNew: true,
				deleted: false,
			})
		},

		/**
		 * The changes as payload patches (null removes a payload value), applied to the cart by the
		 * admin API endpoint or to the order line items here.
		 */
		buildChanges() {
			const parentPayload = { [MANUAL]: true }

			const children = []
			const added = []
			const childrenById = new Map(this.children(this.lineItem).map((child) => [child.id, child]))

			this.rows.forEach((row) => {
				if (row.isNew) {
					added.push({
						id: row.id,
						label: row.label.trim(),
						payload: {
							[FREE_ROW]: true,
							[MANUAL_UNIT_PRICE]: row.price,
							priceTiers: [],
							multiplicator: 1,
							setupPrice: 0,
							filmPrice: 0,
						},
					})

					return
				}

				if (row.deleted) {
					children.push({ id: row.id, remove: true })

					return
				}

				const change = { id: row.id, payload: {} }
				const payload = childrenById.get(row.id)?.payload || {}

				if (this.labelChanged(row)) {
					change.label = row.label.trim()

					// The storefront and the quote PDF build the text from these parts: clear them,
					// so the edited label is shown. The originals are kept for the reset.
					if (!payload[ORIGINAL_LABEL]) {
						change.payload[ORIGINAL_LABEL] = { label: row.initialLabel }
						LABEL_PARTS.forEach((key) => {
							change.payload[ORIGINAL_LABEL][key] = payload[key] ?? null
						})
					}
					LABEL_PARTS.forEach((key) => {
						change.payload[key] = null
					})
				}

				if (this.priceChanged(row)) {
					change.payload[MANUAL_UNIT_PRICE] = row.price

					// The breakdown of setup/film costs doesn't add up to a manual amount anymore
					if (row.isOneOff && payload.positions && !payload[ORIGINAL_POSITIONS]) {
						change.payload[ORIGINAL_POSITIONS] = payload.positions
						change.payload.positions = []
					}
				}

				if (change.label !== undefined || Object.keys(change.payload).length > 0) {
					children.push(change)
				}
			})

			const changes = { payload: parentPayload, children, added }

			if (this.basePrice !== this.initialBasePrice) {
				changes.basePrice = this.basePrice
			}

			return changes
		},

		/**
		 * Back to the configurator calculation: manual values removed, labels restored, added rows
		 * removed. Deleted rows don't come back.
		 */
		buildResetChanges() {
			const children = []

			this.children(this.lineItem).forEach((child) => {
				const payload = child.payload || {}

				if (payload[FREE_ROW] === true) {
					children.push({ id: child.id, remove: true })

					return
				}

				const change = { id: child.id, payload: { [MANUAL_UNIT_PRICE]: null } }
				const original = payload[ORIGINAL_LABEL]

				if (original) {
					change.label = original.label
					LABEL_PARTS.forEach((key) => {
						change.payload[key] = original[key] ?? null
					})
					change.payload[ORIGINAL_LABEL] = null
				}

				if (payload[ORIGINAL_POSITIONS]) {
					change.payload.positions = payload[ORIGINAL_POSITIONS]
					change.payload[ORIGINAL_POSITIONS] = null
				}

				children.push(change)
			})

			// Order creation: the product price comes from the product again. Existing orders keep
			// their product price (like every price of an edited order).
			return { payload: { [MANUAL]: null }, children, added: [], resetPrice: true }
		},

		async onSave() {
			if (this.hasInvalidRows) {
				this.createNotificationError({ message: this.$t('hmnet-configurator.positionEditor.labelRequired') })

				return
			}

			if (!this.hasChanges) {
				this.$emit('modal-close')

				return
			}

			await this.apply(this.buildChanges())
		},

		async onReset() {
			this.showResetConfirm = false
			await this.apply(this.buildResetChanges())
		},

		async apply(changes) {
			this.isSaving = true

			try {
				if (this.mode === 'cart') {
					await this.applyToCart(changes)
				} else {
					await this.applyToOrder(changes)
				}

				this.$emit('saved')
				this.$emit('modal-close')
			} catch {
				this.createNotificationError({ message: this.$t('hmnet-configurator.positionEditor.saveError') })
			} finally {
				this.isSaving = false
			}
		},

		async applyToCart(changes) {
			const store = Store.get('swOrder')
			const contextToken = store.cart.token
			const service = this.cartStoreService

			try {
				await service.httpClient.post(
					`_action/hmnet-configurator/cart/line-item/${this.lineItem.id}`,
					{ salesChannelId: this.salesChannelId, contextToken, ...changes },
					{ headers: service.getBasicHeaders() }
				)
			} finally {
				await store.getCart({ salesChannelId: this.salesChannelId, contextToken })
			}
		},

		/**
		 * Existing order: written to the order version (the grid recalculates it afterwards)
		 */
		async applyToOrder(changes) {
			const context = this.versionContext
			const childrenById = new Map(this.children(this.lineItem).map((child) => [child.id, child]))
			const toSave = []
			const toDelete = []

			// The product line item is written separately, see patchProductLineItem()
			const productData = { payload: this.patchPayload(this.lineItem.payload, changes.payload) }

			if (changes.basePrice !== undefined && this.lineItem.priceDefinition) {
				// Like the inline price edit of the core grid
				productData.priceDefinition = { ...this.lineItem.priceDefinition, price: changes.basePrice }
			}

			changes.children.forEach((change) => {
				const child = childrenById.get(change.id)

				if (!child) {
					return
				}

				if (change.remove) {
					toDelete.push(child.id)

					return
				}

				if (change.label !== undefined) {
					child.label = change.label
				}

				child.payload = this.patchPayload(child.payload, change.payload)
				toSave.push(child)
			})

			changes.added.forEach((added, index) => {
				const unitPrice = added.payload[MANUAL_UNIT_PRICE]
				const child = this.lineItemRepository.create(context, added.id)

				Object.assign(child, {
					versionId: this.lineItem.versionId,
					orderId: this.lineItem.orderId,
					orderVersionId: this.lineItem.orderVersionId,
					parentId: this.lineItem.id,
					parentVersionId: this.lineItem.versionId,
					identifier: added.id,
					type: OPTION_TYPE,
					label: added.label,
					quantity: this.quantity,
					position: this.children(this.lineItem).length + index + 1,
					good: false,
					removable: false,
					stackable: true,
					payload: added.payload,
					// Calculated by the order recalculation
					price: {
						unitPrice,
						totalPrice: unitPrice * this.quantity,
						quantity: this.quantity,
						calculatedTaxes: [],
						taxRules: this.lineItem.price?.taxRules || [],
						referencePrice: null,
						listPrice: null,
						regulationPrice: null,
					},
				})

				toSave.push(child)
			})

			if (toDelete.length > 0) {
				await deleteOrderLineItems(this.lineItemRepository, toDelete, context)
			}

			await patchProductLineItem(this.lineItemRepository, this.lineItem, productData, context)

			for (const entity of toSave) {
				// eslint-disable-next-line no-await-in-loop
				await this.lineItemRepository.save(entity, context)
			}
		},

		patchPayload(payload, patch) {
			const result = { ...(payload || {}) }

			Object.entries(patch || {}).forEach(([key, value]) => {
				if (value === null) {
					delete result[key]
				} else {
					result[key] = value
				}
			})

			return result
		},

		onCancel() {
			this.$emit('modal-close')
		},
	},
})
