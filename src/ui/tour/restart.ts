// «Пройти экскурсию раздела» на листе «?»: лист шлёт событие, слой экскурсии (TourLayer) запускает шаги текущего экрана заново.
export const RESTART_SECTION_TOUR_EVENT = 'erp:restart-section-tour';
export const requestSectionTour = (): void => {
  window.dispatchEvent(new Event(RESTART_SECTION_TOUR_EVENT));
};
