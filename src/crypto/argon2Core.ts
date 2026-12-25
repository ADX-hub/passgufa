import { argon2id } from 'hash-wasm'
import type { Bytes } from './bytes.ts'

export interface Argon2Input {
  password: Bytes
  salt: Bytes
  memoryKib: number
  iterations: number
  parallelism: number
}

export type Argon2Reply = { key: Bytes } | { error: string }

/** Runs Argon2id on the current thread. In the app, use `runArgon2id` instead. */
export async function computeArgon2id(input: Argon2Input): Promise<Bytes> {
  const key = await argon2id({
    password: input.password,
    salt: input.salt,
    memorySize: input.memoryKib,
    iterations: input.iterations,
    parallelism: input.parallelism,
    hashLength: 32,
    outputType: 'binary',
  })
  return new Uint8Array(key)
}
