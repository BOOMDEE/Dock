import { Fragment } from 'react'
import { IconProp } from '@fortawesome/fontawesome-svg-core'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Listbox, Transition } from '@headlessui/react'
import { useTranslation } from 'next-i18next'

import useLocalStorage from '../utils/useLocalStorage'

export const layouts: Array<{ id: number; name: 'Grid' | 'List'; icon: IconProp }> = [
  { id: 1, name: 'List', icon: 'th-list' },
  { id: 2, name: 'Grid', icon: 'th' },
]

const SwitchLayout = () => {
  const [preferredLayout, setPreferredLayout] = useLocalStorage('preferredLayout', layouts[0])
  const { t } = useTranslation()

  return (
    <div className="layout-switch">
      <Listbox value={preferredLayout} onChange={setPreferredLayout}>
        <Listbox.Button className="layout-switch-button">
          <FontAwesomeIcon className="h-3.5 w-3.5" icon={preferredLayout.icon} />
          <span>
            {
              // t('Grid')
              // t('List')
              t(preferredLayout.name)
            }
          </span>
          <FontAwesomeIcon className="opacity-65 ml-auto h-3 w-3" icon="chevron-down" />
        </Listbox.Button>

        <Transition
          as={Fragment}
          enter="transition duration-200 ease-out"
          enterFrom="transform scale-95 opacity-0"
          enterTo="transform scale-100 opacity-100"
          leave="transition duration-100 ease-in"
          leaveFrom="transform scale-100 opacity-100"
          leaveTo="transform scale-95 opacity-0"
        >
          <Listbox.Options className="layout-switch-options focus:outline-none">
            {layouts.map(layout => (
              <Listbox.Option
                key={layout.id}
                className="layout-switch-option cursor-pointer select-none"
                value={layout}
                aria-selected={layout.name === preferredLayout.name}
              >
                <FontAwesomeIcon className="h-3.5 w-3.5" icon={layout.icon} />
                <span className="flex-1 font-medium">
                  {
                    // t('Grid')
                    // t('List')
                    t(layout.name)
                  }
                </span>
                {layout.name === preferredLayout.name && <FontAwesomeIcon className="h-3 w-3" icon="check" />}
              </Listbox.Option>
            ))}
          </Listbox.Options>
        </Transition>
      </Listbox>
    </div>
  )
}

export default SwitchLayout
