// Where this server answers: its public origin and the port it listens on.
import { baseURL } from './auth/auth.ts'

export const origin = new URL(baseURL).origin
export const port = Number(process.env.PORT ?? (new URL(baseURL).port || 4400))
