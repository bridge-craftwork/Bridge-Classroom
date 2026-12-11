<template>
  <!-- The browser presenter as its own page (#/present?code=…), for a second
       screen. The console's Present mode shows the same presenter inline. -->
  <StagePresenter :code="String(route.query.code || '')" />
</template>

<script setup>
import { useRoute } from 'vue-router'
import StagePresenter from '../components/stage/StagePresenter.vue'
const route = useRoute()
</script>
