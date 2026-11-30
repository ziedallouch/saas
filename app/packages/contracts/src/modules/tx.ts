/** An open tenant transaction, opaque here so contracts never depends on pg or Drizzle (spec §6). */
export type TxHandle = { readonly __tx: unique symbol };
