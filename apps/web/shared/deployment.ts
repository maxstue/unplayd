/** Only public deployment metadata, never the full Railway environment. */
export function deployment(env: NodeJS.ProcessEnv) {
  return {
    ...(env.RAILWAY_GIT_COMMIT_SHA && { "service.version": env.RAILWAY_GIT_COMMIT_SHA }),
    ...(env.RAILWAY_ENVIRONMENT_NAME && {
      "deployment.environment.name": env.RAILWAY_ENVIRONMENT_NAME,
    }),
  };
}
