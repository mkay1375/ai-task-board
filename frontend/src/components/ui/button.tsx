import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

const buttonVariants = cva('', {
  variants: {
    variant: {
      default: 'btn',
      primary: 'btn primary',
      quiet: 'btn quiet',
      icon: 'icon-btn',
    },
  },
  defaultVariants: { variant: 'default' },
});

export function Button({
  className,
  variant,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant }), className)}
      {...props}
    />
  );
}

export { buttonVariants };
