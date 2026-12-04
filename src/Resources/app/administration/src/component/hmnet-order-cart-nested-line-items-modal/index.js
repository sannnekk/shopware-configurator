const { Component } = Shopware

/**
 * The core nested line items modal for cart line items (order creation).
 *
 * The core modal loads the children of saved orders from the database (order_line_item by parentId).
 * In the order creation the children only exist in the cart (and have ids like "setup-<id>" that are
 * no UUIDs), so they are taken from the line item itself. Template and look stay the core ones.
 */
Component.extend('hmnet-order-cart-nested-line-items-modal', 'sw-order-nested-line-items-modal', {
	methods: {
		async createdComponent() {
			if (this.lineItem === null) {
				return
			}

			// Same levels as the core: the line item itself 0, its children 1, ...
			this.hmnetSetNestingLevel(this.lineItem, 0)
			this.isLoading = false
		},

		hmnetSetNestingLevel(lineItem, nestingLevel) {
			lineItem.nestingLevel = nestingLevel
			lineItem.children = Array.from(lineItem.children || [])
			lineItem.children.sort(this.naturalSort)
			lineItem.children.forEach((child) => this.hmnetSetNestingLevel(child, nestingLevel + 1))
		},
	},
})
