import template from './sw-product-detail-hmnet-configurator.html.twig'
import './sw-product-detail-hmnet-configurator.scss'

const { Component, Mixin } = Shopware

Component.register('sw-product-detail-hmnet-configurator', {
	template,

	mixins: [Mixin.getByName('notification')],

	data() {
		return {
			showImportModal: false,
		}
	},

	computed: {
		configuratorStore() {
			return Shopware.Store.get('hmnetConfiguratorProduct')
		},

		fields() {
			return this.configuratorStore.fields
		},

		isLoading() {
			return this.configuratorStore.isLoading
		},

		isSaving() {
			return this.configuratorStore.isSaving
		},

		currentLanguageId() {
			if (Shopware.Store && Shopware.Store.get('context')) {
				return Shopware.Store.get('context').api.languageId
			}

			return Shopware.Context.api.languageId
		},

		productId() {
			return this.$route.params.id
		},

		product() {
			return Shopware.Store.get('swProductDetail').product
		},

		productPriceTiers() {
			if (!this.product || !this.product.prices?.length) {
				return []
			}

			return this.product.prices
				.filter((price) => price.ruleId !== null)
				.toSorted((a, b) => a.quantityStart - b.quantityStart)
				.map((price) => ({
					quantityStart: price.quantityStart,
					quantityEnd: price.quantityEnd ?? null,
				}))
		},

		hasFields() {
			return this.fields && this.fields.length > 0
		},
	},

	watch: {
		productId: {
			immediate: true,
			handler() {
				this.loadFields()
			},
		},

		currentLanguageId() {
			this.loadFields()
		},
	},

	methods: {
		onAddField() {
			this.$refs.fieldsEditor?.addField()
		},

		onImport(fields) {
			const count = this.configuratorStore.importFields(fields)

			if (count > 0) {
				this.createNotificationInfo({
					message: this.$tc('hmnet-configurator.import.notification', count, { count }),
				})
			}
		},

		onFieldRemoved(field) {
			// Fields that were never saved have nothing to delete server-side
			if (!field._isNew) {
				this.configuratorStore.fieldIdsToDelete.push(field.id)
			}
		},

		async loadFields() {
			try {
				// No-op when this product/language is already loaded, so
				// unsaved edits survive switching tabs.
				await this.configuratorStore.load(this.productId)
			} catch (error) {
				this.createNotificationError({
					message: this.$tc('hmnet-configurator.notifications.loadError'),
				})

				console.error(error)
			}
		},
	},
})
