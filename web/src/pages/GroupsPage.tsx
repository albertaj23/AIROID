import { useCanManageAny } from '../app/hooks';
import { DndProvider } from '../components/dnd';
import { GroupsBoard } from '../components/groups/GroupsBoard';
import '../styles/pages-b.css';
import '../styles/groups.css';

/** FR-DEV-07: create, rename, describe and delete groups; members are dragged between them. */
export function GroupsPage() {
  const admin = useCanManageAny();
  return (
    <div className="page-b page-groups">
      <div className="page-head">
        <h1>Groups</h1>
      </div>
      <p className="muted small">
        {admin
          ? 'Drag devices between groups, or use “Move to…” on a device.'
          : 'The device groups you can use. An admin manages what is in them.'}
      </p>
      <DndProvider>
        <GroupsBoard />
      </DndProvider>
    </div>
  );
}
