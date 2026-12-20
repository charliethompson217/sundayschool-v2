import { NavLink } from '@mantine/core';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';

type Props = {
  expanded: boolean;
  onClick: () => void;
};

export function NavToggle({ expanded, onClick }: Props) {
  return (
    <NavLink
      component="button"
      type="button"
      mt="auto"
      aria-label={expanded ? 'Collapse navigation' : 'Expand navigation'}
      aria-expanded={expanded}
      leftSection={
        expanded ? <ChevronsLeft size="1.2rem" strokeWidth={1.5} /> : <ChevronsRight size="1.2rem" strokeWidth={1.5} />
      }
      onClick={onClick}
    />
  );
}
