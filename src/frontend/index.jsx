import React from 'react';
import ForgeReconciler from '@forge/react';
import SimulateForm from './views/SimulateForm';

const App = () => {
  return (
    <SimulateForm />
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
