/// <reference types="expo/types" />

declare namespace NodeJS {
  interface ProcessEnv {
    /** Base URL of the PulseOps API, e.g. `http://localhost:4000/api/v1`. Optional in demo mode. */
    EXPO_PUBLIC_API_URL?: string;
  }
}
