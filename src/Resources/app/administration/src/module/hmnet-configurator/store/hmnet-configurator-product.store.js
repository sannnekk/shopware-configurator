/**
 * Holds the configurator fields of the product currently opened in the
 * product detail page. Living in a store (instead of the tab component)
 * keeps unsaved edits when switching tabs and lets the product detail's
 * main save button persist them.
 */
const { Criteria, EntityCollection } = Shopware.Data

function getFieldRepository() {
	return Shopware.Service('repositoryFactory').create('hmnet_configurator_field')
}

function getCurrentLanguageId() {
	if (Shopware.Store && Shopware.Store.get('context')) {
		return Shopware.Store.get('context').api.languageId
	}

	return Shopware.Context.api.languageId
}

export function createEmptyCollection(entityName) {
	return new EntityCollection(entityName, entityName, Shopware.Context.api)
}

/**
 * Criteria for the configurator positions of a product incl. options and possibilities,
 * sorted like the editor shows them.
 */
export function createFieldsCriteria(productId) {
	const criteria = new Criteria(1, 50)

	criteria.addFilter(Criteria.equals('productId', productId))
	criteria.addSorting(Criteria.sort('position', 'ASC'))
	criteria.addAssociation('options.possibilities')
	criteria.addSorting(Criteria.sort('options.position', 'ASC'))
	criteria.addSorting(Criteria.sort('options.possibilities.position', 'ASC'))

	return criteria
}

function sortByPosition(collection) {
	return Array.from(collection ?? []).toSorted(
		(a, b) => (a.position ?? 0) - (b.position ?? 0)
	)
}

/**
 * Creates new (unsaved) copies of the given positions incl. options and possibilities.
 * Translated names are copied in the current admin language.
 */
function copyField(source, productId, position) {
	const repositoryFactory = Shopware.Service('repositoryFactory')
	const context = Shopware.Context.api

	const field = repositoryFactory.create('hmnet_configurator_field').create(context)
	field.productId = productId
	field.position = position
	field.name = source.translated?.name ?? source.name ?? ''
	field.isRequired = !!source.isRequired
	field.isVisible = !!source.isVisible
	field.options = createEmptyCollection('hmnet_configurator_option')

	sortByPosition(source.options).forEach((sourceOption, optionIndex) => {
		const option = repositoryFactory.create('hmnet_configurator_option').create(context)
		option.fieldId = field.id
		option.position = optionIndex + 1
		option.name = sourceOption.translated?.name ?? sourceOption.name ?? ''
		option.setupPrice = sourceOption.setupPrice ?? null
		option.filmPrice = sourceOption.filmPrice ?? null
		option.priceTiers = Array.isArray(sourceOption.priceTiers)
			? sourceOption.priceTiers.map((tier) => ({ ...tier }))
			: null
		option.possibilities = createEmptyCollection('hmnet_configurator_option_possibility')

		sortByPosition(sourceOption.possibilities).forEach((sourcePossibility, possibilityIndex) => {
			const possibility = repositoryFactory
				.create('hmnet_configurator_option_possibility')
				.create(context)
			possibility.optionId = option.id
			possibility.position = possibilityIndex + 1
			possibility.name = sourcePossibility.translated?.name ?? sourcePossibility.name ?? ''
			possibility.multiplicator = sourcePossibility.multiplicator ?? 1

			option.possibilities.add(possibility)
		})

		field.options.add(option)
	})

	return field
}

Shopware.Store.register({
	id: 'hmnetConfiguratorProduct',

	state() {
		return {
			fields: null,
			fieldIdsToDelete: [],
			loadedProductId: null,
			loadedLanguageId: null,
			isLoading: false,
			isSaving: false,
		}
	},

	actions: {
		async load(productId, { force = false } = {}) {
			if (!productId) {
				this.reset()
				this.fields = createEmptyCollection('hmnet_configurator_field')
				return
			}

			const languageId = getCurrentLanguageId()

			if (
				!force &&
				this.fields &&
				this.loadedProductId === productId &&
				this.loadedLanguageId === languageId
			) {
				return
			}

			// Unsaved changes of another product must never be carried over
			if (this.loadedProductId !== productId || !this.fields) {
				this.fieldIdsToDelete = []
				this.fields = createEmptyCollection('hmnet_configurator_field')
			}

			this.isLoading = true

			try {
				const result = await getFieldRepository().search(
					createFieldsCriteria(productId),
					Shopware.Context.api
				)

				const fields =
					result && result.length
						? result
						: createEmptyCollection('hmnet_configurator_field')

				fields.forEach((field) => {
					if (!field.options) {
						field.options = createEmptyCollection('hmnet_configurator_option')
						return
					}

					field.options.forEach((option) => {
						if (!option.possibilities) {
							option.possibilities = createEmptyCollection(
								'hmnet_configurator_option_possibility'
							)
						}
					})
				})

				this.fields = fields
				this.loadedProductId = productId
				this.loadedLanguageId = languageId
			} catch (error) {
				this.fields = createEmptyCollection('hmnet_configurator_field')
				this.loadedProductId = null
				this.loadedLanguageId = null

				throw error
			} finally {
				this.isLoading = false
			}
		},

		/**
		 * Appends unsaved copies of the given positions (e.g. of another product). They are
		 * persisted with the next save like positions added by hand.
		 */
		importFields(sourceFields) {
			if (!this.fields || !this.loadedProductId) {
				return 0
			}

			const sources = Array.from(sourceFields ?? [])

			sources.forEach((source) => {
				// Appended after the existing positions
				this.fields.add(copyField(source, this.loadedProductId, this.fields.length))
			})

			return sources.length
		},

		hasChanges() {
			if (!this.fields || !this.loadedProductId) {
				return false
			}

			if (this.fieldIdsToDelete.length > 0) {
				return true
			}

			const repository = getFieldRepository()

			return Array.from(this.fields).some(
				(field) => field._isNew || repository.hasChanges(field)
			)
		},

		/**
		 * Persists all fields and deletions. Throws on error, notifications
		 * are up to the caller.
		 */
		async save() {
			if (!this.fields || !this.loadedProductId) {
				return
			}

			const productId = this.loadedProductId
			const repository = getFieldRepository()

			this.isSaving = true

			try {
				const fieldsToSave = Array.from(this.fields).map((field, index) => {
					field.productId = productId
					field.position = index
					return field
				})

				await Promise.all(
					fieldsToSave.map((field) =>
						repository.save(field, Shopware.Context.api)
					)
				)

				while (this.fieldIdsToDelete.length > 0) {
					await repository.delete(this.fieldIdsToDelete[0], Shopware.Context.api)
					this.fieldIdsToDelete.shift()
				}

				await this.load(productId, { force: true })
			} finally {
				this.isSaving = false
			}
		},

		reset() {
			this.fields = null
			this.fieldIdsToDelete = []
			this.loadedProductId = null
			this.loadedLanguageId = null
			this.isLoading = false
			this.isSaving = false
		},
	},
})
