/** An error whose message is written for the user, and holds none of their data. */
export class UserError extends Error {
  readonly canRetry: boolean

  constructor(message: string, canRetry = false) {
    super(message)
    this.canRetry = canRetry
  }
}
