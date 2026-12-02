// Temporary stand-in for pages that aren't built yet. Delete once all are done.
export function Placeholder({ title, todo }: { title: string; todo: string[] }) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">Not built yet. Planned:</p>
      <ul className="list-disc pl-6 text-sm">
        {todo.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </div>
  );
}
