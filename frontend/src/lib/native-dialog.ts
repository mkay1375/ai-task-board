import {
  useLayoutEffect,
  useRef,
  type PointerEvent,
  type MouseEvent,
  type SyntheticEvent,
} from 'react';

export function useNativeDialog(
  open: boolean,
  onClose: () => void,
  canClose = true,
) {
  const ref = useRef<HTMLDialogElement>(null);
  const state = useRef({ open, onClose, canClose });
  state.current = { open, onClose, canClose };
  const startedOutside = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);
  const outside = (
    event: PointerEvent<HTMLDialogElement> | MouseEvent<HTMLDialogElement>,
  ) => {
    if (event.target !== event.currentTarget) return false;
    const rect = event.currentTarget.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  };
  const close = () => {
    if (state.current.canClose) state.current.onClose();
  };
  return {
    ref,
    onCancel(event: SyntheticEvent<HTMLDialogElement>) {
      event.preventDefault();
      close();
    },
    onClose() {
      startedOutside.current = false;
      if (state.current.open) close();
    },
    onPointerDown(event: PointerEvent<HTMLDialogElement>) {
      startedOutside.current = event.button === 0 && outside(event);
    },
    onPointerCancel() {
      startedOutside.current = false;
    },
    onClick(event: MouseEvent<HTMLDialogElement>) {
      const dismiss = startedOutside.current && outside(event);
      startedOutside.current = false;
      if (dismiss) close();
    },
  };
}
