<script setup lang="ts">
import { clearLeavingItem, freezeLeavingItem } from "~/utils/item-motion";

withDefaults(defineProps<{ tag?: string }>(), { tag: "div" });
</script>

<template>
  <TransitionGroup
    :tag="tag"
    name="list-item"
    class="relative"
    @before-leave="freezeLeavingItem"
    @after-leave="clearLeavingItem"
    @leave-cancelled="clearLeavingItem"
  >
    <slot />
  </TransitionGroup>
</template>
