<?php

declare(strict_types=1);

namespace HMnet\Configurator\Migration;

use Doctrine\DBAL\Connection;
use Shopware\Core\Framework\Migration\MigrationStep;

/**
 * Per-discount switch "Nach vorherigen Rabatten berechnen": the percentage is taken from the
 * amount that is left after the discounts calculated before it (higher promotion priority),
 * see ConfiguratorPromotionProcessor.
 */
class Migration1795770000AddApplyAfterPreviousDiscounts extends MigrationStep
{
	public function getCreationTimestamp(): int
	{
		return 1795770000;
	}

	public function update(Connection $connection): void
	{
		$columns = $connection->fetchFirstColumn('SHOW COLUMNS FROM `hmnet_promotion_discount_setting`');

		if (\in_array('apply_after_previous_discounts', $columns, true)) {
			return;
		}

		$connection->executeStatement(
			'ALTER TABLE `hmnet_promotion_discount_setting`
			ADD COLUMN `apply_after_previous_discounts` TINYINT(1) NOT NULL DEFAULT 0 AFTER `include_configurator_options`'
		);
	}

	public function updateDestructive(Connection $connection): void
	{
	}
}
