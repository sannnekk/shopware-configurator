import template from './hmnet-configurator-fields-editor.html.twig'
import './hmnet-configurator-fields-editor.scss'
import { createEmptyCollection } from '../../store/hmnet-configurator-product.store'

const { Component } = Shopware

/**
 * Table editor for configurator positions (fields → options → possibilities).
 * Works directly on the passed EntityCollection; persisting is up to the parent
 * (product detail store or bulk edit).
 */
Component.register('hmnet-configurator-fields-editor', {
	template,

	inject: ['repositoryFactory'],

	emits: ['field-removed'],

	props: {
		fields: {
			type: Object,
			required: false,
			default: null,
		},
		productId: {
			type: String,
			required: false,
			default: null,
		},
		// [{ quantityStart, quantityEnd }] used as structure for new options
		defaultPriceTiers: {
			type: Array,
			required: false,
			default: () => [],
		},
		isLoading: {
			type: Boolean,
			required: false,
			default: false,
		},
		disabled: {
			type: Boolean,
			required: false,
			default: false,
		},
	},

	computed: {
		configuratorFieldRepository() {
			return this.repositoryFactory.create('hmnet_configurator_field')
		},

		configuratorOptionRepository() {
			return this.repositoryFactory.create('hmnet_configurator_option')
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
	},

	methods: {
		addField() {
			if (!this.fields) {
				return
			}

			const newField = this.configuratorFieldRepository.create(
				Shopware.Context.api
			)

			newField.productId = this.productId
			newField.position = this.fields.length
			newField.isVisible = true
			newField.isRequired = false
			newField.options = createEmptyCollection('hmnet_configurator_option')

			this.fields.add(newField)
		},

		onRemoveField(fieldId) {
			if (!this.fields) {
				return
			}

			const field = this.fields.get(fieldId)

			this.fields.remove(fieldId)

			if (field) {
				this.$emit('field-removed', field)
			}
		},

		onAddOption(fieldId) {
			const field = this.fields.find((f) => f.id === fieldId)

			if (!field) {
				return
			}

			if (!field.options) {
				field.options = createEmptyCollection('hmnet_configurator_option')
			}

			const newOption = this.configuratorOptionRepository.create(
				Shopware.Context.api
			)

			newOption.fieldId = fieldId
			newOption.position = field.options.length ? field.options.length + 1 : 1
			newOption.name = ''
			newOption.possibilities = createEmptyCollection(
				'hmnet_configurator_option_possibility'
			)
			newOption.priceTiers = this.getDefaultPriceTiers()

			field.options.add(newOption)
		},

		getDefaultPriceTiers() {
			// Use the product's tier structure if available
			if (this.defaultPriceTiers.length > 0) {
				return this.getEmptyPriceTiers()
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
			return this.defaultPriceTiers.map((tier) => ({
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
	},
})
