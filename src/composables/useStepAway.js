// useStepAway — a student steps away from the class for a moment. They keep
// their seat and a bot plays it (the table service's `away`), their camera,
// microphone and speakers go off if they're on the class video, and their table
// mates and the teacher see that they're away. "I'm back" undoes all of it.
//
// The seat's state is the service's, so it survives a reload. `want` is what
// this student last chose: StudentAway.vue keeps the seat in step with it when
// they are seated, or moved, while away.
//
// Singleton pattern (module-level state) per project convention.

import { computed, ref } from 'vue'
import { useClassVideo } from './useClassVideo.js'
import { useRemoteTable } from './useRemoteTable.js'
import { useTableSocket } from './useTableSocket.js'

const want = ref(false)

export function useStepAway() {
  const { video, stepAway: videoAway } = useClassVideo()
  const { seats, yourSeats } = useRemoteTable()
  const socket = useTableSocket()

  const seated = computed(() => yourSeats.value.length > 0)
  const seatAway = computed(() => yourSeats.value.some((s) => seats.value[s]?.away))
  const away = computed(() => want.value || seatAway.value)
  /** Seated and away, but the service has them playing. */
  const unsynced = computed(() => want.value && seated.value && !seatAway.value)

  const sendSeat = () => socket.send({ t: 'away', on: want.value })

  async function stepAway(on) {
    want.value = !!on
    // (going away, StudentAway.vue sends it: `unsynced`)
    if (!on && seated.value) sendSeat()
    await videoAway(want.value)
    // changed their mind while the camera was still turning off
    if (video.away !== want.value) await videoAway(want.value)
  }

  return { away, seated, unsynced, stepAway, sendSeat, reset: () => { want.value = false } }
}
