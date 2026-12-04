import { Navigate, useOutletContext } from 'react-router-dom';
import { useSession } from '../../api/react';
import { isPlatformStaff } from '../../data/platformRoles';

// Sends people to the orders board when their role does not allow a page. The server also
// refuses the data, so this is only about not showing a screen that will not work.
function Require({ roles, children }) {
  const { tenant } = useOutletContext();
  const session = useSession();
  if (!session || (!roles.includes(session.role) && !isPlatformStaff(session.role))) {
    return <Navigate to={`/staff/${tenant.slug}/orders`} replace />;
  }
  return children;
}

export const RequireManager = ({ children }) => <Require roles={['owner', 'manager']}>{children}</Require>;
export const RequireOwner = ({ children }) => <Require roles={['owner']}>{children}</Require>;
