/**
 * Writes fields of a product order line item (in the order version of the given context).
 *
 * Shopware's ProductLineItemCommandValidator rejects the merge of the order version, if the
 * payload of a product line item (it contains "productNumber") is written without productId and
 * referencedId ("CONTENT__PRODUCT_LINE_ITEM_INCONSISTENT"). The repository only sends changed
 * fields, so productId and referencedId are sent explicitly here, with their unchanged values.
 *
 * @param {Object} repository order_line_item repository
 * @param {Object} lineItem product order line item
 * @param {Object} data fields to write, e.g. { payload, priceDefinition }
 * @param {Object} context version context of the order
 * @returns {Promise}
 */
export default function patchProductLineItem(repository, lineItem, data, context) {
	const headers = repository.buildHeaders(context)

	return repository.httpClient.patch(
		`${repository.route}/${lineItem.id}`,
		{
			...data,
			productId: lineItem.productId,
			referencedId: lineItem.referencedId,
		},
		repository.buildRequestConfig(headers)
	)
}
