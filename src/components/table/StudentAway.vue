<template>
  <!-- This student has stepped away (☕ on the table or in the class video): the
       table is covered until they're back, so nothing is played by accident. -->
  <div v-if="away" class="sa">
    <div class="sa-card" role="dialog" aria-label="You’ve stepped away">
      <h2>☕ You’ve stepped away</h2>
      <p v-if="seated">A bot is playing for you. Your seat is kept, and your table can see that you’re away.</p>
      <p v-if="video.away">Your camera, microphone and speakers are off.</p>
      <button class="sa-back" @click="stepAway(false)">I’m back</button>
    </div>
  </div>
</template>

<script setup>
import { onBeforeUnmount, watch } from 'vue'
import { useClassVideo } from '../../composables/useClassVideo.js'
import { useStepAway } from '../../composables/useStepAway.js'

const { video } = useClassVideo()
const { away, seated, unsynced, stepAway, sendSeat, reset } = useStepAway()
// Away before the class began, or seated again while away: tell the service.
watch(unsynced, (u) => { if (u) sendSeat() }, { immediate: true })
onBeforeUnmount(reset)
</script>

<style scoped>
.sa { position: fixed; inset: 0; z-index: 1440; display: flex; align-items: flex-start; justify-content: center; overflow-y: auto; padding: 16px; background: rgb(0 0 0 / 0.55); }
.sa-card { margin: auto; max-width: 440px; padding: 24px 28px; border-radius: 14px; background: #fff4e0; color: #5a3a00; font-size: 18px; text-align: center; box-shadow: 0 10px 40px rgb(0 0 0 / 0.4); }
.sa-card h2 { margin: 0 0 10px; font-size: 24px; }
.sa-card p { margin: 0 0 12px; }
.sa-back { font: inherit; font-size: 20px; font-weight: 700; margin-top: 6px; padding: 12px 32px; border: 0; border-radius: 10px; background: #1f7a4f; color: #fff; cursor: pointer; }
</style>
