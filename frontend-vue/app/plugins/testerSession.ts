import { watch } from 'vue'
import { followOtherTabs, keepTesterDataOf } from '../utils/testerHistory'

/**
 * Ties what the Tester keeps in the browser to the session: it is forgotten
 * when the user signs out, here or in another tab, and when a page opens
 * signed out or with another account.
 */
export default defineDmsPlugin(() => {
  const { user } = useDmsUserSession<{ _id: string }>()
  watch(() => user.value?._id ?? null, keepTesterDataOf, {
    immediate: true,
    flush: 'sync',
  })
  window.addEventListener('storage', followOtherTabs)
})
