<template>
  <!-- The teacher is recording the class (utils/recording.js): students are told,
       the way Zoom tells them. -->
  <div v-if="on" class="rn" role="status" title="Your teacher is recording the class: the sound, your teacher’s camera and screen, with made-up names for students. Your camera isn’t recorded.">
    <span class="rn-dot"></span> Sound Recording
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useDisplay } from '../../composables/useDisplay.js'
import { REC_ALL_KEY } from '../../utils/recording.js'

const relay = useDisplay()
const on = computed(() => !!relay.forAll(REC_ALL_KEY)?.on)
</script>

<style scoped>
.rn { position: fixed; left: 10px; bottom: 10px; z-index: 1450; display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 99px; background: rgb(17 24 39 / 0.85); color: #fff; font-size: 14px; font-weight: 700; pointer-events: auto; }
.rn-dot { width: 10px; height: 10px; border-radius: 50%; background: #ef4444; }
</style>
