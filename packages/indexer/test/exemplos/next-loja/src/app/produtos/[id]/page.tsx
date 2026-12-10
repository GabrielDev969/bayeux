export default async function Produto({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const produto = await fetch(`/api/produtos/${id}`).then((r) => r.json());
  return <h1>{produto.nome}</h1>;
}
