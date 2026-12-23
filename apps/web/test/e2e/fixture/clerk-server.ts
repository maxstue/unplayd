/** Replaces Clerk's Backend API client in the test layer. */
export const clerkClient = () => ({ users: { deleteUser: async () => {} } });
