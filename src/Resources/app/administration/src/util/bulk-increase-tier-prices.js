const { Criteria } = Shopware.Data
const { chunk } = Shopware.Utils.array

const PRODUCT_CHUNK_SIZE = 50
const PRICE_PAGE_SIZE = 500

// Commercial rounding to 2 decimals (prices are never negative)
export function round2(value) {
	return Math.round((value + Number.EPSILON) * 100) / 100
}

export function isValidPercent(percent) {
	return typeof percent === 'number' && Number.isFinite(percent) && percent !== 0 && percent > -100
}

function scalePriceCollection(prices, factor) {
	if (!Array.isArray(prices)) {
		return prices
	}

	// Only gross/net of the tier price; listPrice/regulationPrice stay as they are
	return prices.map((price) => ({
		...price,
		gross: round2((price.gross ?? 0) * factor),
		net: round2((price.net ?? 0) * factor),
	}))
}

async function fetchTierPrices(repository, productIds) {
	const rows = []
	let page = 1

	while (true) {
		const criteria = new Criteria(page, PRICE_PAGE_SIZE)
		criteria.addFilter(Criteria.equalsAny('productId', productIds))

		// eslint-disable-next-line no-await-in-loop
		const result = await repository.search(criteria, Shopware.Context.api)
		rows.push(...result)

		if (result.length < PRICE_PAGE_SIZE) {
			return rows
		}

		page += 1
	}
}

/**
 * Raises (or lowers, for negative values) all advanced/tier prices
 * (product_price) of the given products by `percent`.
 */
export async function increaseTierPrices(productIds, percent) {
	if (!isValidPercent(percent) || !productIds?.length) {
		return
	}

	const factor = 1 + percent / 100
	const repository = Shopware.Service('repositoryFactory').create('product_price')
	const syncService = Shopware.Service('syncService')

	for (const ids of chunk(productIds, PRODUCT_CHUNK_SIZE)) {
		// eslint-disable-next-line no-await-in-loop
		const tierPrices = await fetchTierPrices(repository, ids)

		if (!tierPrices.length) {
			continue
		}

		const payload = tierPrices.map((tierPrice) => ({
			id: tierPrice.id,
			price: scalePriceCollection(tierPrice.price, factor),
		}))

		// eslint-disable-next-line no-await-in-loop
		await syncService.sync(
			{
				'hmnet-tier-price-percent': {
					entity: 'product_price',
					action: 'upsert',
					payload,
				},
			},
			{},
			{ 'single-operation': 1 }
		)
	}
}
