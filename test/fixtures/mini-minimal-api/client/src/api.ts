export async function listItems(): Promise<unknown> {
  const res = await fetch("/api/items");
  return res.json();
}

export async function createItem(): Promise<unknown> {
  const res = await fetch("/api/items", { method: "POST" });
  return res.json();
}

export async function getV2Item(id: number): Promise<unknown> {
  const res = await fetch(`/api/v2/items/${id}`);
  return res.json();
}

export async function getExtRoot(): Promise<unknown> {
  const res = await fetch("/ext-root");
  return res.json();
}
