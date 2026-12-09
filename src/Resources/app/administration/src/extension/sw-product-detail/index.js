import template from './sw-product-detail.html.twig'

const { Component } = Shopware

function getConfiguratorStore() {
	return Shopware.Store.get('hmnetConfiguratorProduct')
}

Component.override('sw-product-detail', {
	template,

	watch: {
		productId(newId, oldId) {
			if (newId !== oldId) {
				getConfiguratorStore().reset()
			}
		},
	},

	created() {
		getConfiguratorStore().reset()
	},

	beforeUnmount() {
		getConfiguratorStore().reset()
	},

	methods: {
		/**
		 * Also persist the configurator data (kept in the store across tabs)
		 * when the main "Save" button / Ctrl+S is used.
		 */
		async saveProduct() {
			const result = await this.$super('saveProduct')

			if (result !== 'success' && result !== 'empty') {
				return result
			}

			const configuratorStore = getConfiguratorStore()

			if (!configuratorStore.hasChanges()) {
				return result
			}

			Shopware.Store.get('swProductDetail').setLoading(['product', true])

			try {
				await configuratorStore.save()
			} catch (error) {
				console.error(error)

				// Shown by onSaveFinished as error instead of the success checkmark
				return {
					response: {
						data: {
							errors: [
								{
									detail: this.$tc('hmnet-configurator.notifications.saveError'),
								},
							],
						},
					},
				}
			} finally {
				Shopware.Store.get('swProductDetail').setLoading(['product', false])
			}

			return 'success'
		},

		/**
		 * Ask to save before switching the language when only configurator
		 * data changed, otherwise the reload would discard these edits.
		 */
		abortOnLanguageChange() {
			return this.$super('abortOnLanguageChange') || getConfiguratorStore().hasChanges()
		},

		onChangeLanguage(languageId) {
			// Drop configurator state of the previous language; the tab reloads it
			getConfiguratorStore().reset()

			return this.$super('onChangeLanguage', languageId)
		},
	},
})
