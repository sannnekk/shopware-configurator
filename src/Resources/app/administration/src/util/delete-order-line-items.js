/**
 * Deletes order line items in the order version of the given context.
 *
 * Not with `repository.syncDeleted()`: the sync API writes directly and does not record the
 * deletion in the version, so merging the order version ("Speichern") would not delete the line
 * items in the order (they stayed and were duplicated by every new configuration). The REST delete
 * goes through the repository and is recorded like the core's own deletions in the order detail.
 *
 * @param {Object} repository order_line_item repository
 * @param {string[]} ids line item ids
 * @param {Object} context version context of the order
 * @returns {Promise}
 */
export default async function deleteOrderLineItems(repository, ids, context) {
	for (const id of ids) {
		// eslint-disable-next-line no-await-in-loop
		await repository.delete(id, context)
	}
}
