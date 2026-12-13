interface MetaFieldProps {
  label: string;
  value: string;
}

export function MetaField({ label, value }: MetaFieldProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-sm leading-[18px] font-medium tracking-[0.02em] text-foreground">
        {label}
      </span>
      <span className="text-sm leading-[21px] text-muted-foreground">{value}</span>
    </div>
  );
}
