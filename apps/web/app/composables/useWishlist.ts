import type { WishlistView } from "#shared/library";

/** The user's wishlist by release, shared by the overview and its own page. */
export const useWishlist = () => useLazyFetch<WishlistView>("/api/library/wishlist", browserLoad);
