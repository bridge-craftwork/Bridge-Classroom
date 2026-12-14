<template>
  <!-- A small chat window over the table or the console: the messages, oldest
       first, and a line to write in. The messages travel on the display relay
       (key `chat`), so nothing is stored: they go with the session. -->
  <div class="cb" :class="placement" role="dialog" :aria-label="title">
    <div class="cb-head">
      <b>{{ title }}</b>
      <button class="cb-x" title="Close" @click="$emit('close')">&times;</button>
    </div>
    <div ref="list" class="cb-list">
      <p v-if="!messages.length" class="cb-empty">{{ empty }}</p>
      <div v-for="m in messages" :key="m.id" class="cb-msg" :class="{ mine: m.mine, teacher: m.teacher }">
        <span class="cb-who">{{ m.who }}<span v-if="m.where" class="cb-where"> · {{ m.where }}</span></span>
        <span class="cb-text">{{ m.text }}</span>
      </div>
    </div>
    <form class="cb-send" @submit.prevent="send">
      <select v-if="targets.length" :value="target" class="cb-to" aria-label="Send to" @change="$emit('update:target', $event.target.value)">
        <option v-for="o in targets" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
      <input ref="input" v-model="text" class="cb-input" maxlength="500" :placeholder="placeholder" aria-label="Message">
      <button class="cb-btn" :disabled="!text.trim()">Send</button>
    </form>
  </div>
</template>

<script setup>
import { nextTick, onMounted, ref, watch } from 'vue'

const props = defineProps({
  /** [{ id, who, where?, text, mine?, teacher? }], oldest first */
  messages: { type: Array, default: () => [] },
  title: { type: String, default: 'Chat' },
  empty: { type: String, default: 'No messages yet.' },
  placeholder: { type: String, default: 'Write a message…' },
  /** Where a message can go (the console): [{ value, label }]; none = one place. */
  targets: { type: Array, default: () => [] },
  target: { type: String, default: '' },
  /** 'table' (over the student's table) or 'console' */
  placement: { type: String, default: 'table' },
})
const emit = defineEmits(['send', 'close', 'update:target'])

const text = ref('')
const list = ref(null)
const input = ref(null)

function send() {
  const t = text.value.trim()
  if (!t) return
  emit('send', t)
  text.value = ''
}
function toBottom() {
  nextTick(() => { if (list.value) list.value.scrollTop = list.value.scrollHeight })
}
watch(() => props.messages.length, toBottom)
onMounted(() => { toBottom(); input.value?.focus() })
</script>

<style scoped>
.cb { position: absolute; z-index: 1500; display: flex; flex-direction: column; width: min(360px, calc(100% - 32px)); max-height: min(420px, 60%); background: #fff; border-radius: 10px; box-shadow: 0 8px 30px rgb(0 0 0 / 0.35); font-size: 16px; color: #1d2b24; }
.cb.table { left: 16px; bottom: 16px; }
.cb.console { position: fixed; right: 16px; bottom: 16px; max-height: min(480px, 70vh); }
.cb-head { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px 6px; }
.cb-x { font-size: 24px; line-height: 1; border: 0; background: none; cursor: pointer; color: #555; }
.cb-list { flex: 1; overflow-y: auto; padding: 0 12px 6px; display: flex; flex-direction: column; gap: 6px; min-height: 80px; }
.cb-empty { color: #777; margin: 8px 0; }
.cb-msg { display: flex; flex-direction: column; background: #eef3f0; border-radius: 8px; padding: 6px 9px; max-width: 92%; }
.cb-msg.mine { align-self: flex-end; background: #dceee3; }
.cb-msg.teacher { background: #fff1e0; }
.cb-who { font-size: 13px; font-weight: 700; color: #3c5a4a; }
.cb-where { font-weight: 400; }
.cb-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.cb-send { display: flex; gap: 6px; padding: 8px 12px 12px; border-top: 1px solid #e3e8e5; flex-wrap: wrap; }
.cb-to { font: inherit; font-size: 15px; padding: 6px; border-radius: 6px; border: 1px solid #c5d0ca; }
.cb-input { flex: 1; min-width: 120px; font: inherit; padding: 7px 9px; border-radius: 6px; border: 1px solid #c5d0ca; }
.cb-btn { font: inherit; font-weight: 700; padding: 7px 14px; border-radius: 6px; border: 0; background: #1f7a4f; color: #fff; cursor: pointer; }
.cb-btn:disabled { opacity: 0.5; cursor: default; }
</style>
