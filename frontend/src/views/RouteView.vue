<script setup lang="ts">
import SequencePathwayPanel from '@/components/roadmap/SequencePathwayPanel.vue'
import { useS3JourneyStore } from '@/stores/s3Journey'
const s3 = useS3JourneyStore()
</script>
<template><SequencePathwayPanel :key="s3.activeTrack" /></template>
