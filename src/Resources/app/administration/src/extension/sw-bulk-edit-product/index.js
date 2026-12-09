import template from './sw-bulk-edit-product.html.twig'
import { increaseTierPrices, isValidPercent } from '../../util/bulk-increase-tier-prices'
import {
	applyConfigurator,
	changeConfiguratorPrices,
	clearConfigurator,
} from '../../util/bulk-edit-configurator'
import { createEmptyCollection } from '../../module/hmnet-configurator/store/hmnet-configurator-product.store'

const { Component } = Shopware

function createConfiguratorState() {
	return {
		active: false,
		type: 'overwrite',
		fields: createEmptyCollection('hmnet_configurator_field'),
	}
}

function createConfiguratorPercentState() {
	return {
		active: false,
		percent: null,
		tiers: true,
		setup: true,
		film: true,
	}
}

Component.override('sw-bulk-edit-product', {
	template,

	data() {
		return {
			hmnetPricePercent: {
				active: false,
				percent: null,
			},
			hmnetConfigurator: createConfiguratorState(),
			hmnetConfiguratorPercent: createConfiguratorPercentState(),
			hmnetShowConfiguratorModal: false,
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

		hmnetConfiguratorFieldCount() {
			return this.hmnetConfigurator.fields?.length ?? 0
		},

		hmnetIsConfiguratorActive() {
			const { active, type } = this.hmnetConfigurator

			if (!active) {
				return false
			}

			return type === 'clear' || this.hmnetConfiguratorFieldCount > 0
		},

		// Replacing/clearing deletes the existing positions anyway
		hmnetIsConfiguratorPercentBlocked() {
			return (
				this.hmnetConfigurator.active &&
				['overwrite', 'clear'].includes(this.hmnetConfigurator.type)
			)
		},

		hmnetIsConfiguratorPercentActive() {
			const state = this.hmnetConfiguratorPercent

			return (
				state.active &&
				!this.hmnetIsConfiguratorPercentBlocked &&
				isValidPercent(state.percent) &&
				(state.tiers || state.setup || state.film)
			)
		},

		hasSelectedChanges() {
			return (
				this.$super('hasSelectedChanges') ||
				this.hmnetIsPricePercentActive ||
				this.hmnetIsConfiguratorActive ||
				this.hmnetIsConfiguratorPercentActive
			)
		},
	},

	watch: {
		hmnetIsAdvancedPricesChanged(isChanged) {
			// Both changes at once would conflict
			if (isChanged) {
				this.hmnetPricePercent.active = false
			}
		},

		hmnetIsConfiguratorPercentBlocked(isBlocked) {
			if (isBlocked) {
				this.hmnetConfiguratorPercent.active = false
			}
		},
	},

	methods: {
		hmnetOnAddConfiguratorField() {
			this.$refs.hmnetConfiguratorEditor?.addField()
		},

		async hmnetRunCustomChanges() {
			const ids = this.selectedIds

			if (this.hmnetIsPricePercentActive) {
				await increaseTierPrices(ids, this.hmnetPricePercent.percent)
			}

			if (this.hmnetIsConfiguratorPercentActive) {
				const { percent, tiers, setup, film } = this.hmnetConfiguratorPercent
				await changeConfiguratorPrices(ids, percent, { tiers, setup, film })
			}

			if (this.hmnetIsConfiguratorActive) {
				const { type, fields } = this.hmnetConfigurator

				if (type === 'clear') {
					await clearConfigurator(ids)
				} else {
					await applyConfigurator(ids, fields, type)
				}
			}
		},

		hmnetResetCustomChanges() {
			this.hmnetPricePercent = { active: false, percent: null }
			this.hmnetConfigurator = createConfiguratorState()
			this.hmnetConfiguratorPercent = createConfiguratorPercentState()
		},

		async onSave() {
			const hasCustomChanges =
				this.hmnetIsPricePercentActive ||
				this.hmnetIsConfiguratorActive ||
				this.hmnetIsConfiguratorPercentActive

			if (!hasCustomChanges) {
				return this.$super('onSave')
			}

			this.isLoading = true

			try {
				await this.hmnetRunCustomChanges()
			} catch (error) {
				console.error(error)
				this.processStatus = 'fail'
				this.isLoading = false

				return undefined
			}

			this.hmnetResetCustomChanges()

			// Persists the other bulk changes (if any); without any it resolves as success
			return this.$super('onSave')
		},
	},
})
