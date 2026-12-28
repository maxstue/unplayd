<script setup lang="ts">
// Signed-in users start on their overview, which also holds the search.
definePageMeta({
  middleware: (to) => {
    if (useAuth().isSignedIn.value) {
      return navigateTo({ path: "/dashboard", query: to.query }, { replace: true });
    }
  },
});
useHead({ title: "Unplayd" });
</script>

<template>
  <section aria-labelledby="discover-title">
    <LandingHero />
  </section>
</template>
