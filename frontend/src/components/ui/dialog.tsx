import { Dialog as Primitive } from '@base-ui/react/dialog';
import { cn } from 'cn';

export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogClose = Primitive.Close;
export const DialogTitle = Primitive.Title;
export const DialogDescription = Primitive.Description;

export function DialogContent({ className, ...props }: Primitive.Popup.Props) {
  return (
    <Primitive.Portal>
      <Primitive.Backdrop className="fixed inset-0 z-50 bg-(--backdrop) backdrop-blur-[2px]" />
      <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center p-4">
        <Primitive.Popup
          data-slot="dialog-content"
          className={cn(
            'pointer-events-auto max-h-[85dvh] w-full max-w-[560px] overflow-auto rounded-xl border border-(--line) bg-(--surface) text-(--ink) shadow-(--shadow) outline-none',
            className,
          )}
          {...props}
        />
      </div>
    </Primitive.Portal>
  );
}
