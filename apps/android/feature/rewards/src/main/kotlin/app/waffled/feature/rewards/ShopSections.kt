package app.waffled.feature.rewards

/** The shop's category filter: the chips on offer and the rewards each one shows. */
object ShopSections {

    /** Categories that hold a reward; only those earn a chip. */
    fun categories(rewards: List<RewardsApi.Reward>): List<ShopCategory> {
        val used = rewards.mapTo(mutableSetOf()) { ShopCategory.of(it.category) }
        return ShopCategory.entries.filter { it in used }
    }

    /** The chip in force, or null for All: a chip whose category emptied out stops filtering. */
    fun active(selected: String?, rewards: List<RewardsApi.Reward>): String? =
        selected?.takeIf { key -> categories(rewards).any { it.key == key } }

    fun of(rewards: List<RewardsApi.Reward>, selected: String?): List<Pair<ShopCategory, List<RewardsApi.Reward>>> {
        val key = active(selected, rewards)
        return categories(rewards)
            .filter { key == null || it.key == key }
            .map { category -> category to rewards.filter { ShopCategory.of(it.category) == category } }
    }
}
