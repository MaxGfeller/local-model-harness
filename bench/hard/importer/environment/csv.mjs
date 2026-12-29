// v1 assumed a single input chunk and no quoted fields.
export async function* records(chunks) {
  for await (const chunk of chunks) {
    for (const line of chunk.toString().trim().split('\n')) yield line.split(',');
  }
}
