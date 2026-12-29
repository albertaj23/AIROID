// The keyboard host of the explorer grid: selection, Delete, F2 and `?` for its cards.
import { useNavigate } from 'react-router';
import { explorerSelection, useHostExplorerSelection } from '../../app/explorerSelection';
import { useSelectionShortcuts } from './useSelectionShortcuts';

export function ExplorerSelection() {
  const navigate = useNavigate();
  useHostExplorerSelection();
  return useSelectionShortcuts({
    selection: explorerSelection,
    root: () => document.getElementById('devices'),
    open: (id) => void navigate(`/devices/${id}`),
  });
}
