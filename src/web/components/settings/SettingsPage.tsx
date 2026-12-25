import { Icon } from '../ui.tsx';
import { CATEGORIES, type PageProps } from './categories.tsx';
import './settings.css';

/** The list of categories: how a phone gets to them. */
function CategoryList() {
  return (
    <>
      <h2 className="page-title">Settings</h2>
      <ul className="card categories">
        {CATEGORIES.map(({ id, title, intro, icon }) => (
          <li key={id}>
            <a href={`#settings/${id}`}>
              <Icon path={icon} />
              <span><b>{title}</b><small>{intro}</small></span>
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

export function SettingsPage({ id, ...props }: PageProps & { id?: string }) {
  const category = CATEGORIES.find((c) => c.id === id);
  if (!category) return <div className="settings"><CategoryList /></div>;
  return (
    // A new key per category: nothing typed or said on one page survives onto another.
    <div className="settings" key={category.id}>
      <a className="back" href="#settings">‹ All settings</a>
      <h2 className="page-title">{category.title}</h2>
      <p className="intro">{category.intro}</p>
      {category.page(props)}
    </div>
  );
}
