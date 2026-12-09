import template from './sw-bulk-edit-product.html.twig'
import { increaseTierPrices, isValidPercent } from '../../util/bulk-increase-tier-prices'

const { Component } = Shopware

Component.override('sw-bulk-edit-product', {
	template,

	data() {
		return {
			hmnetPricePercent: {
				active: false,
				percent: null,
			},
		}
	},

	computed: {
		hmnetIsAdvancedPricesChanged() {
			return !!this.bulkEditProduct?.prices?.isChanged
		},

		hmnetIsPricePercentActive() {
			return (
				this.hmnetPricePercent.active &&
				!this.hmnetIsAdvancedPricesChanged &&
				isValidPercent(this.hmnetPricePercent.percent)
			)
		},

		hasSelectedChanges() {
			return this.$super('hasSelectedChanges') || this.hmnetIsPricePercentActive
		},
	},

	watch: {
		hmnetIsAdvancedPricesChanged(isChanged) {
			// Both changes at once would conflict
			if (isChanged) {
				this.hmnetPricePercent.active = false
			}
		},
	},

	methods: {
		async onSave() {
			if (!this.hmnetIsPricePercentActive) {
				return this.$super('onSave')
			}

			this.isLoading = true

			try {
				await increaseTierPrices(this.selectedIds, this.hmnetPricePercent.percent)
			} catch (error) {
				console.error(error)
				this.processStatus = 'fail'
				this.isLoading = false

				return undefined
			}

			this.hmnetPricePercent = { active: false, percent: null }

			// Persists the other bulk changes (if any); without any it resolves as success
			return this.$super('onSave')
		},
	},
})
