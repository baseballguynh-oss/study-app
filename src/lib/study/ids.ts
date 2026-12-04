const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Shape check only. A forged id that is not a uuid must read as "not found", not as a Postgres 22P02 error. */
export const isUuid = (s: string): boolean => UUID.test(s);
