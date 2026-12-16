import type { QueryItem, RecordFields, Schema, Storage } from 'globalstorage';

export interface ProductRecord<
  T extends RecordFields = RecordFields,
> extends QueryItem<T> {
  recordId: string;
}

export function keepsExternalId(entity: string): boolean;

export const productSchema: Schema;

export function productId(
  entity: string,
  scope: string,
  externalId: string,
): string;

export function productData<T extends RecordFields>(
  entity: string,
  externalId: string,
  data: T,
): Omit<T, 'externalId'> & { externalId?: string };

export function productRecord<T extends RecordFields>(
  item: QueryItem<T> | null,
): ProductRecord<Omit<T, 'externalId'>> | null;

export function findProductRecord<T extends RecordFields = RecordFields>(
  storage: Storage,
  externalId: string,
  options?: {
    entity?: string;
    entities?: Iterable<string>;
    scope?: string;
    permit?: (record: ProductRecord<T>) => boolean | Promise<boolean>;
  },
): Promise<ProductRecord<T> | null>;
