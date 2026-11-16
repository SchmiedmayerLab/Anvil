// Keep CSS in the browser bundle without adding side-effect CSS imports to the
// public type declarations. Consumers load the exported stylesheet explicitly.
import './styles.css';
export * from './index';
