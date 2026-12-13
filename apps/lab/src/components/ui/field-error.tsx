/** Keep a field's invalid state, description and announcement in sync. */
export function fieldAccessibility(id: string, errors: readonly unknown[], required?: boolean) {
  return {
    "aria-invalid": errors.length > 0 || undefined,
    "aria-describedby": errors.length ? `${id}-error` : undefined,
    "aria-required": required || undefined,
  };
}

export function FieldError({ id, errors }: { id: string; errors: readonly unknown[] }) {
  if (!errors.length) return null;
  return (
    <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
      {errors.map(String).join("; ")}
    </p>
  );
}

export async function submitAccessibleForm(
  element: HTMLFormElement,
  submit: () => Promise<unknown>,
) {
  await submit();
  requestAnimationFrame(() => element.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}
