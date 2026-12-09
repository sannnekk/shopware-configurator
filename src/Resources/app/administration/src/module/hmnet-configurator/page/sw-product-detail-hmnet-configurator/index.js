import template from './sw-product-detail-hmnet-configurator.html.twig'
import './sw-product-detail-hmnet-configurator.scss'
import { createEmptyCollection } from '../../store/hmnet-configurator-product.store'

const { Component, Mixin } = Shopware

Component.register('sw-product-detail-hmnet-configurator', {
	template,

	inject: ['repositoryFactory'],

	mixins: [Mixin.getByName('notification')],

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

		configuratorFieldRepository() {
			return this.repositoryFactory.create('hmnet_configurator_field')
		},

		configuratorOptionRepository() {
			return this.repositoryFactory.create('hmnet_configurator_option')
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

		columns() {
			return [
				{
					label: this.$tc('hmnet-configurator.table.columns.name'),
					property: 'name',
					type: 'string',
					inlineEdit: 'string',
					allowResize: true,
					primary: true,
					width: '200px',
				},
				{
					label: this.$tc('hmnet-configurator.table.columns.isRequired'),
					property: 'isRequired',
					type: 'boolean',
					inlineEdit: 'boolean',
					allowResize: true,
				},
				{
					label: this.$tc('hmnet-configurator.table.columns.isVisible'),
					property: 'isVisible',
					type: 'boolean',
					inlineEdit: 'boolean',
					allowResize: true,
				},
				{
					label: this.$tc('hmnet-configurator.table.columns.options'),
					property: 'options',
					allowResize: true,
					inlineEdit: true,
				},
			]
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
		createEmptyOptionCollection() {
			return createEmptyCollection('hmnet_configurator_option')
		},

		createEmptyPossibilityCollection() {
			return createEmptyCollection('hmnet_configurator_option_possibility')
		},

		onAddField() {
			const newField = this.configuratorFieldRepository.create(
				Shopware.Context.api
			)

			newField.productId = this.productId
			newField.position = this.fields.length
			newField.isVisible = true
			newField.isRequired = false

			this.fields.add(newField)
		},

		onRemoveField(fieldId) {
			if (!this.fields) {
				return
			}

			const field = this.fields.get(fieldId)

			this.fields.remove(fieldId)

			// Fields that were never saved have nothing to delete server-side
			if (field && !field._isNew) {
				this.configuratorStore.fieldIdsToDelete.push(fieldId)
			}
		},

		onAddOption(fieldId) {
			const field = this.fields.find((f) => f.id === fieldId)

			if (!field) {
				return
			}

			if (!field.options) {
				field.options = this.createEmptyOptionCollection()
			}

			const newOption = this.configuratorOptionRepository.create(
				Shopware.Context.api
			)

			newOption.fieldId = fieldId
			newOption.position = field.options.length ? field.options.length + 1 : 1
			newOption.name = ''
			newOption.possibilities = this.createEmptyPossibilityCollection()
			newOption.priceTiers = this.getDefaultPriceTiers()

			field.options.add(newOption)
		},

		getDefaultPriceTiers() {
			// If product has price tiers, use them as the default structure
			if (this.productPriceTiers.length > 0) {
				return this.productPriceTiers.map((tier) => ({
					quantityStart: tier.quantityStart,
					quantityEnd: tier.quantityEnd,
					price: 0.0,
				}))
			}

			// Otherwise create a single default tier
			return [
				{
					quantityStart: 1,
					quantityEnd: null,
					price: 0.0,
				},
			]
		},

		getEmptyPriceTiers() {
			return this.productPriceTiers.map((tier) => ({
				quantityStart: tier.quantityStart,
				quantityEnd: tier.quantityEnd,
				price: 0.0,
			}))
		},

		onRegenerateTiers(fieldId) {
			const field = this.fields.find((f) => f.id === fieldId)

			if (!field || !field.options) {
				return
			}

			field.options.forEach((option) => {
				option.priceTiers = this.getEmptyPriceTiers()
			})
		},

		onRemoveOption(fieldId, optionId) {
			const field = this.fields.find((f) => f.id === fieldId)

			if (!field || !field.options) {
				return
			}

			field.options.remove(optionId)
		},

		onRemovePossibility(optionId, possibilityId) {
			if (!this.fields) {
				return
			}

			const field = this.fields.find((candidate) => {
				if (!candidate.options) {
					return false
				}

				return !!candidate.options.get(optionId)
			})

			if (!field) {
				return
			}

			const option = field.options.get(optionId)

			if (!option || !option.possibilities) {
				return
			}

			option.possibilities.remove(possibilityId)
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
