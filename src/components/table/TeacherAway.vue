<template>
  <!-- The teacher has stepped away (☕ in their class video): a note at the top
       of every student's screen until they're back. -->
  <div v-if="away" class="ta" role="status">☕ Your teacher will be right back</div>
</template>

<script setup>
import { computed } from 'vue'
import { useDisplay } from '../../composables/useDisplay.js'
import { AWAY_KEY } from '../../utils/display.js'

const relay = useDisplay()
const away = computed(() => !!relay.forAll(AWAY_KEY)?.on)
</script>

<style scoped>
.ta { position: fixed; top: 10px; left: 50%; transform: translateX(-50%); z-index: 1450; max-width: calc(100vw - 24px); padding: 10px 20px; border-radius: 99px; background: #fff4e0; color: #5a3a00; font-size: 18px; font-weight: 700; box-shadow: 0 6px 24px rgb(0 0 0 / 0.3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
</style>
