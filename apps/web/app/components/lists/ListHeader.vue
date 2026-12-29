<script setup lang="ts">
import { gameCount, type SharedListView } from "#shared/lists";
defineProps<{ list: Pick<SharedListView, "name" | "description" | "items"> }>();
</script>

<template>
  <header>
    <h1 class="wrap-anywhere">{{ list.name }}</h1>
    <p class="mt-2 text-stage-foreground">{{ gameCount(list.items.length) }}</p>
    <p
      v-if="list.description"
      class="mt-4 max-w-2xl leading-relaxed wrap-anywhere whitespace-pre-line"
    >
      {{ list.description }}
    </p>
  </header>
</template>
