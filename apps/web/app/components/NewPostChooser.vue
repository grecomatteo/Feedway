<script setup lang="ts">
/**
 * The window «Per quale cliente?» of «Nuovo post» (revisione 1.0, 13), in the agency's shell: a
 * move to `…/post/nuovo` from a page of the app stays on that page and opens the window. With one
 * client the move goes on (the page opens its editor); while the clients are still being read too.
 */
const org = useOrganization()
const router = useRouter()
const chooser = useNewPostChooser()

const chooserPath = () => org.to('/post/nuovo')
// «Indietro» and «Avanti» of the browser go where they go: stopping them would trap the person
let traversing = false
const onPopState = () => (traversing = true)
window.addEventListener('popstate', onPopState)
const remove = router.beforeEach((to, from) => {
  if (traversing || from.matched.length === 0) return
  if (to.path.replace(/\/$/, '') !== chooserPath()) return
  if (chooser.status.value !== 'success' || chooser.usable.value.length < 2) return
  chooser.ask(to.query)
  return false
})
// a page that changes takes the window away with it
const removeAfter = router.afterEach((to, from, failure) => {
  traversing = false
  if (!failure && to.path !== from.path) chooser.open.value = false
})
onBeforeUnmount(() => {
  remove()
  removeAfter()
  window.removeEventListener('popstate', onPopState)
})
</script>

<template>
  <ClientChooser
    v-model:open="chooser.open.value"
    :clients="chooser.clients.value"
    @choose="chooser.choose"
  />
</template>
