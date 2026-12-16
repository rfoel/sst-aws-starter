// DynamoDB access. One table, generic keys (pk = partition, sk = sort), so new entities don't need new tables:
//
//   pk               sk                    what
//   CODE#<email>     CODE                  pending login code (expires in 10 min)
//   SESSION#<token>  SESSION               a logged-in browser (expires in 30 days)
//   USER#<email>     NOTE#<id>             a note (ids start with the time, so a Query on pk lists them in order)
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { Resource } from 'sst';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TableName = Resource.Table.name;

export const now = () => Math.floor(Date.now() / 1000);

export async function get<T>(pk: string, sk: string): Promise<T | undefined> {
  const r = await db.send(new GetCommand({ TableName, Key: { pk, sk } }));
  const item = r.Item as (T & { expiresAt?: number }) | undefined;
  // TTL deletion can take a while, so expired items are skipped here
  if (item?.expiresAt && item.expiresAt < now()) return undefined;
  return item;
}

export const put = (item: Record<string, unknown>) => db.send(new PutCommand({ TableName, Item: item }));

export const remove = (pk: string, sk: string) => db.send(new DeleteCommand({ TableName, Key: { pk, sk } }));

/** Adds 1 to a counter and returns the new value. */
export async function increment(pk: string, sk: string, field: string): Promise<number> {
  const r = await db.send(
    new UpdateCommand({
      TableName,
      Key: { pk, sk },
      UpdateExpression: 'ADD #f :one',
      ExpressionAttributeNames: { '#f': field },
      ExpressionAttributeValues: { ':one': 1 },
      ReturnValues: 'UPDATED_NEW',
    }),
  );
  return r.Attributes?.[field] as number;
}

export async function query<T>(pk: string, skPrefix: string, limit = 100): Promise<T[]> {
  const r = await db.send(
    new QueryCommand({
      TableName,
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :sk)',
      ExpressionAttributeValues: { ':pk': pk, ':sk': skPrefix },
      ScanIndexForward: false, // newest first
      Limit: limit,
    }),
  );
  return (r.Items ?? []) as T[];
}
