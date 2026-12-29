// Interactive hover button for navigation (§20.3). The label is the accessible name; the
// sliding duplicate and the arrow are decoration.
import type { ButtonHTMLAttributes } from 'react';
import { Link, type LinkProps } from 'react-router';
import { Icon } from '../icons';
import '../../styles/effects.css';

interface Common {
  /** The label. */
  children: string;
  size?: 'md' | 'sm';
}

export type NavButtonProps = Common &
  (
    | (Omit<LinkProps, 'children'> & { to: LinkProps['to'] })
    | (Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { to?: undefined })
  );

function Content({ label }: { label: string }) {
  return (
    <>
      <span className="navbtn__dot" aria-hidden="true" />
      <span className="navbtn__label">{label}</span>
      <span className="navbtn__over" aria-hidden="true">
        <span>{label}</span>
        <Icon name="arrow-right" />
      </span>
    </>
  );
}

const classes = (size: Common['size'], extra: string | undefined) =>
  ['navbtn', size === 'sm' && 'navbtn--sm', extra].filter(Boolean).join(' ');

export function NavButton(props: NavButtonProps) {
  if (props.to !== undefined) {
    const { children, size, className, ...rest } = props;
    return (
      <Link {...rest} className={classes(size, className as string | undefined)}>
        <Content label={children} />
      </Link>
    );
  }
  const { children, size, className, type = 'button', to: _to, ...rest } = props;
  return (
    <button {...rest} type={type} className={classes(size, className)}>
      <Content label={children} />
    </button>
  );
}
