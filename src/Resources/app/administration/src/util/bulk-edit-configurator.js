import { round2, isValidPercent } from './bulk-increase-tier-prices'

const { Criteria } = Shopware.Data
const { chunk } = Shopware.Utils.array
const { createId } = Shopware.Utils

const PRODUCT_CHUNK_SIZE = 50
const PAGE_SIZE = 500

function getRepository(entityName) {
	return Shopware.Service('repositoryFactory').create(entityName)
}

function sync(key, entity, action, payload) {
	if (!payload.length) {
		return Promise.resolve()
	}

	return Shopware.Service('syncService').sync(
		{ [key]: { entity, action, payload } },
		{},
		{ 'single-operation': 1 }
	)
}

async function searchAll(entityName, buildCriteria) {
	const repository = getRepository(entityName)
	const rows = []
	let page = 1

	while (true) {
		const criteria = buildCriteria(new Criteria(page, PAGE_SIZE))

		// eslint-disable-next-line no-await-in-loop
		const result = await repository.search(criteria, Shopware.Context.api)
		rows.push(...result)

		if (result.length < PAGE_SIZE) {
			return rows
		}

		page += 1
	}
}

function fetchFieldsOfProducts(productIds) {
	return searchAll('hmnet_configurator_field', (criteria) =>
		criteria.addFilter(Criteria.equalsAny('productId', productIds))
	)
}

/**
 * Changes configurator option prices of the given products by `percent`.
 * `targets` selects which prices: { tiers, setup, film }.
 */
export async function changeConfiguratorPrices(productIds, percent, targets) {
	if (!isValidPercent(percent) || !productIds?.length) {
		return
	}

	const factor = 1 + percent / 100
	const scale = (value) => (typeof value === 'number' ? round2(value * factor) : value)

	for (const ids of chunk(productIds, PRODUCT_CHUNK_SIZE)) {
		// eslint-disable-next-line no-await-in-loop
		const options = await searchAll('hmnet_configurator_option', (criteria) =>
			criteria.addFilter(Criteria.equalsAny('field.productId', ids))
		)

		const payload = options.map((option) => {
			const update = { id: option.id }

			if (targets.tiers && Array.isArray(option.priceTiers)) {
				update.priceTiers = option.priceTiers.map((tier) => ({
					...tier,
					price: scale(tier.price),
				}))
			}

			if (targets.setup) {
				update.setupPrice = scale(option.setupPrice)
			}

			if (targets.film) {
				update.filmPrice = scale(option.filmPrice)
			}

			return update
		})

		// eslint-disable-next-line no-await-in-loop
		await sync('hmnet-configurator-price-percent', 'hmnet_configurator_option', 'upsert', payload)
	}
}

/**
 * Deletes all configurator positions (cascading to options/possibilities).
 */
export async function clearConfigurator(productIds) {
	for (const ids of chunk(productIds, PRODUCT_CHUNK_SIZE)) {
		// eslint-disable-next-line no-await-in-loop
		const fields = await fetchFieldsOfProducts(ids)

		// eslint-disable-next-line no-await-in-loop
		await sync(
			'hmnet-configurator-clear',
			'hmnet_configurator_field',
			'delete',
			fields.map((field) => ({ id: field.id }))
		)
	}
}

function translated(name) {
	const value = name ?? ''
	const { languageId, systemLanguageId } = Shopware.Context.api

	// The system language translation is required when creating entities
	return {
		[systemLanguageId]: { name: value },
		[languageId]: { name: value },
	}
}

function sortByPosition(collection) {
	return Array.from(collection ?? []).toSorted(
		(a, b) => (a.position ?? 0) - (b.position ?? 0)
	)
}

function buildFieldPayload(field, productId, position) {
	return {
		id: createId(),
		productId,
		position,
		isRequired: !!field.isRequired,
		isVisible: !!field.isVisible,
		translations: translated(field.name),
		options: sortByPosition(field.options).map((option, optionIndex) => ({
			id: createId(),
			position: optionIndex + 1,
			setupPrice: option.setupPrice ?? null,
			filmPrice: option.filmPrice ?? null,
			priceTiers: Array.isArray(option.priceTiers)
				? option.priceTiers.map((tier) => ({ ...tier }))
				: null,
			translations: translated(option.name),
			possibilities: sortByPosition(option.possibilities).map(
				(possibility, possibilityIndex) => ({
					id: createId(),
					position: possibilityIndex + 1,
					multiplicator: possibility.multiplicator ?? 1,
					translations: translated(possibility.name),
				})
			),
		})),
	}
}

/**
 * Copies the template positions to the given products.
 * mode 'overwrite' replaces existing positions, 'add' appends them.
 */
export async function applyConfigurator(productIds, templateFields, mode) {
	const template = Array.from(templateFields ?? [])

	if (mode === 'overwrite') {
		await clearConfigurator(productIds)
	}

	if (!template.length) {
		return
	}

	for (const ids of chunk(productIds, PRODUCT_CHUNK_SIZE)) {
		const nextPosition = {}

		if (mode === 'add') {
			// eslint-disable-next-line no-await-in-loop
			const existing = await fetchFieldsOfProducts(ids)

			existing.forEach((field) => {
				nextPosition[field.productId] = Math.max(
					nextPosition[field.productId] ?? 0,
					(field.position ?? 0) + 1
				)
			})
		}

		const payload = ids.flatMap((productId) => {
			const start = nextPosition[productId] ?? 0

			return template.map((field, index) =>
				buildFieldPayload(field, productId, start + index)
			)
		})

		// eslint-disable-next-line no-await-in-loop
		await sync('hmnet-configurator-apply', 'hmnet_configurator_field', 'upsert', payload)
	}
}
