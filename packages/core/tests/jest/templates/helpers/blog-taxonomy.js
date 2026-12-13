/**
 * The requests of the blog editor for categories (`@/lib/post-taxonomy`), answered from `state`: the categories of the team,
 * the ones the post has, and a `save` mock that records what the page sends. Use as
 * `jest.mock('@/lib/post-taxonomy', () => jest.requireActual('./helpers/blog-taxonomy').taxonomyModule(), { virtual: true })`.
 */
const state = { categories: [], linked: [], save: jest.fn(async () => {}) }

function taxonomyModule() {
  const actual = jest.requireActual('../../../../templates/projects/blog/lib/post-taxonomy')
  return {
    ...actual,
    fetchCategories: async () => state.categories,
    fetchPostCategoryIds: async () => state.linked,
    savePostCategoryIds: (...args) => state.save(...args),
  }
}

module.exports = { state, taxonomyModule }
